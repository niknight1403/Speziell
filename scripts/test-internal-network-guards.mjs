import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { withInternalBrowser } from './internal-browser.mjs';

function check(condition, code) {
  if (!condition) throw new Error(code);
}

const guardUrl = new URL('./internal-network-guard.mjs', import.meta.url).href;
const nodeProbe = `
  import dns from 'node:dns';
  import http from 'node:http';
  import https from 'node:https';
  import net from 'node:net';
  import tls from 'node:tls';
  let backendCalls = 0;
  const stub = () => { backendCalls++; return { end() {} }; };
  globalThis.fetch = async () => { backendCalls++; return 'local'; };
  http.request = stub; http.get = stub;
  https.request = stub; https.get = stub;
  net.connect = stub; net.createConnection = stub;
  net.Socket.prototype.connect = function () { backendCalls++; return this; };
  dns.lookup = () => { backendCalls++; return 'local'; };
  dns.resolve = () => { backendCalls++; return 'local'; };
  dns.promises.lookup = async (host) => { backendCalls++; return { address: host, family: 4 }; };
  dns.promises.resolve = async () => { backendCalls++; return ['local']; };
  class FakeWebSocket { constructor() { backendCalls++; } }
  globalThis.WebSocket = FakeWebSocket;
  const { installInternalNetworkGuard, INTERNAL_NETWORK_BLOCKED_CODE } = await import(${JSON.stringify(guardUrl)});
  installInternalNetworkGuard();
  async function mustBlock(operation) {
    let caught;
    try { await operation(); } catch (error) { caught = error; }
    if (caught?.code !== INTERNAL_NETWORK_BLOCKED_CODE) throw new Error('S115_NODE_TARGET_NOT_BLOCKED');
  }
  await mustBlock(() => fetch('http://s115-external.invalid/probe'));
  await mustBlock(() => fetch('https://192.0.2.1/probe'));
  await mustBlock(() => http.request('http://s115-external.invalid/probe'));
  await mustBlock(() => http.request('http://127.0.0.1:54321/probe', { hostname: '192.0.2.1' }));
  await mustBlock(() => https.request({ hostname: '192.0.2.1', port: 443 }));
  await mustBlock(() => https.request(new URL('https://127.0.0.1:54321/probe'), { host: 's115-external.invalid' }));
  await mustBlock(() => net.connect({ host: 's115-external.invalid', port: 80 }));
  await mustBlock(() => tls.connect({ host: '192.0.2.1', port: 443 }));
  await mustBlock(() => dns.lookup('s115-external.invalid', () => {}));
  await mustBlock(() => dns.resolve('s115-external.invalid', () => {}));
  await mustBlock(() => dns.promises.lookup('s115-external.invalid'));
  await mustBlock(() => dns.promises.resolve('s115-external.invalid'));
  await mustBlock(() => new WebSocket('ws://s115-external.invalid/probe'));
  if (backendCalls !== 0) throw new Error('S115_NON_LOOPBACK_REACHED_NETWORK_BACKEND');
  await fetch('http://127.0.0.1:54321/probe');
  http.request('http://127.0.0.1:54321/probe');
  http.request('http://127.0.0.1:54321/probe', { hostname: '::1' });
  https.request({ hostname: '127.0.0.1', port: 54321 });
  net.connect({ host: '127.0.0.1', port: 54321 });
  tls.connect({ host: '::1', port: 54321 });
  dns.lookup('127.0.0.1', () => {});
  await dns.promises.lookup('::1');
  new WebSocket('ws://127.0.0.1:54321/probe');
  new net.Socket().connect({ host: '127.0.0.1', port: 54321 });
  if (backendCalls !== 10) throw new Error('S115_LOOPBACK_TARGET_NOT_ALLOWED');
  process.stdout.write('PASS_S115_NODE\\n');
`;

const nodeResult = spawnSync(process.execPath, ['--input-type=module', '--eval', nodeProbe], {
  encoding: 'utf8',
  env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
});
check(nodeResult.status === 0 && nodeResult.stdout.trim() === 'PASS_S115_NODE' && !nodeResult.stderr,
  'S115_NODE_NETWORK_GUARD_PROBE_FAILED');

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end('<!doctype html><title>S115 loopback probe</title>');
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const address = server.address();
check(address && typeof address === 'object' && address.address === '127.0.0.1', 'S115_BROWSER_PROBE_BIND_NOT_LOOPBACK');
const base = `http://127.0.0.1:${address.port}`;
let browserBlockedByHarness = false;
try {
  await withInternalBrowser(base, async (browser) => {
    await browser.go('/');
    check(await browser.evaluate("fetch('/s115-local').then(response => response.status)") === 200,
      'S115_BROWSER_LOOPBACK_TARGET_NOT_ALLOWED');
    for (const target of ['http://s115-external.invalid/probe', 'https://192.0.2.1/probe']) {
      const result = await browser.evaluate(`fetch(${JSON.stringify(target)}, {signal: AbortSignal.timeout(3000)}).then(() => 'allowed', () => 'blocked')`);
      check(result === 'blocked', 'S115_BROWSER_TARGET_NOT_BLOCKED');
    }
  });
} catch (error) {
  if (error?.message !== 'NON_LOOPBACK_REQUEST_OR_INTERCEPTION_FAILURE') {
    throw new Error('S115_BROWSER_NETWORK_GUARD_PROBE_FAILED');
  }
  browserBlockedByHarness = true;
} finally {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
check(browserBlockedByHarness, 'S115_BROWSER_GUARD_DID_NOT_FAIL_CLOSED');
console.log('PASS S115 Node HTTP/TLS/socket/DNS/WebSocket and Chromium probes: loopback allowed; non-loopback targets blocked before network use.');
