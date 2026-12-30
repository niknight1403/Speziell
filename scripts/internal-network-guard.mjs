import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export const INTERNAL_NETWORK_BLOCKED_CODE = 'INTERNAL_NETWORK_NON_LOOPBACK_BLOCKED';
const installedKey = Symbol.for('speziell.internalNetworkGuard.installed');
const loopbackHosts = new Set(['127.0.0.1', '::1']);

function block() {
  const error = new Error(INTERNAL_NETWORK_BLOCKED_CODE);
  error.code = INTERNAL_NETWORK_BLOCKED_CODE;
  throw error;
}

function normalizeHost(host) {
  if (typeof host !== 'string') return '';
  let normalized = host.toLowerCase();
  if (normalized.startsWith('[') && normalized.endsWith(']')) normalized = normalized.slice(1, -1);
  return normalized;
}

function assertLoopbackHost(host) {
  if (!loopbackHosts.has(normalizeHost(host))) block();
}

function urlForTarget(input, defaultProtocol) {
  if (input instanceof URL) return input;
  if (typeof input === 'string') return new URL(input);
  if (input && typeof input === 'object' && typeof input.url === 'string') return new URL(input.url);
  if (input && typeof input === 'object') {
    if (input.socketPath !== undefined || input.path !== undefined && input.host === undefined && input.hostname === undefined) block();
    const host = input.hostname ?? input.host;
    if (typeof host !== 'string') block();
    const protocol = typeof input.protocol === 'string' ? input.protocol : defaultProtocol;
    const urlHost = host === '::1' ? '[::1]' : host;
    return new URL(`${protocol}//${urlHost}`);
  }
  return block();
}

function assertNetworkTarget(input, defaultProtocol = 'http:') {
  let url;
  try {
    url = urlForTarget(input, defaultProtocol);
  } catch {
    return block();
  }
  if (url.protocol === 'data:' || url.protocol === 'about:') return;
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) block();
  assertLoopbackHost(url.hostname);
}

function assertSocketTarget(args) {
  const first = args[0];
  if (typeof first === 'number') {
    assertLoopbackHost(typeof args[1] === 'string' ? args[1] : undefined);
    return;
  }
  if (Array.isArray(first)) {
    const normalized = first[0];
    if (!normalized || typeof normalized !== 'object' || normalized.path !== undefined) block();
    assertLoopbackHost(normalized.host ?? normalized.hostname);
    return;
  }
  if (first && typeof first === 'object') {
    if (first.path !== undefined || first.socketPath !== undefined) block();
    assertLoopbackHost(first.host ?? first.hostname);
    return;
  }
  block();
}

let approvedSocketConnectDepth = 0;
function callApprovedSocketConnect(original, receiver, args) {
  approvedSocketConnectDepth += 1;
  try {
    return Reflect.apply(original, receiver, args);
  } finally {
    approvedSocketConnectDepth -= 1;
  }
}

function patchRequestMethods(module, defaultProtocol) {
  for (const method of ['request', 'get']) {
    const original = module[method];
    if (typeof original !== 'function') continue;
    module[method] = function (...args) {
      assertNetworkTarget(args[0], defaultProtocol);
      const override = args[1];
      if (override && typeof override === 'object' && !(override instanceof URL)) {
        if (override.socketPath !== undefined) block();
        if (override.host !== undefined || override.hostname !== undefined || override.protocol !== undefined) {
          const base = urlForTarget(args[0], defaultProtocol);
          assertNetworkTarget({
            hostname: override.hostname ?? override.host ?? base.hostname,
            protocol: override.protocol ?? base.protocol,
          });
        }
      }
      return Reflect.apply(original, this, args);
    };
  }
}

function patchDnsLookup(module) {
  const original = module.lookup;
  if (typeof original !== 'function') return;
  module.lookup = function (host, ...args) {
    assertLoopbackHost(host);
    return Reflect.apply(original, this, [host, ...args]);
  };
}

function patchDnsResolverMethods(module) {
  if (!module) return;
  for (const method of [
    'lookupService', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname',
    'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv',
    'resolveTxt', 'reverse',
  ]) {
    if (typeof module[method] === 'function') module[method] = block;
  }
}

export function installInternalNetworkGuard() {
  if (globalThis[installedKey]) return;

  const originalFetch = globalThis.fetch;
  if (typeof originalFetch === 'function') {
    globalThis.fetch = function (input, init) {
      assertNetworkTarget(input);
      return Reflect.apply(originalFetch, this, [input, init]);
    };
  }

  const originalSocketConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    if (!(args.length === 0 && approvedSocketConnectDepth > 0)) assertSocketTarget(args);
    return Reflect.apply(originalSocketConnect, this, args);
  };
  for (const method of ['connect', 'createConnection']) {
    const original = net[method];
    if (typeof original !== 'function') continue;
    net[method] = function (...args) {
      assertSocketTarget(args);
      return callApprovedSocketConnect(original, this, args);
    };
  }

  patchRequestMethods(http, 'http:');
  patchRequestMethods(https, 'https:');
  const originalTlsConnect = tls.connect;
  tls.connect = function (...args) {
    assertSocketTarget(args);
    return callApprovedSocketConnect(originalTlsConnect, this, args);
  };

  patchDnsLookup(dns);
  patchDnsResolverMethods(dns);
  patchDnsLookup(dns.promises);
  patchDnsResolverMethods(dns.promises);
  patchDnsResolverMethods(dns.Resolver?.prototype);
  patchDnsResolverMethods(dns.promises?.Resolver?.prototype);

  const OriginalWebSocket = globalThis.WebSocket;
  if (typeof OriginalWebSocket === 'function') {
    globalThis.WebSocket = new Proxy(OriginalWebSocket, {
      construct(target, args, newTarget) {
        assertNetworkTarget(args[0], 'ws:');
        return Reflect.construct(target, args, newTarget);
      },
    });
  }

  Object.defineProperty(globalThis, installedKey, { value: true, configurable: false });
}
