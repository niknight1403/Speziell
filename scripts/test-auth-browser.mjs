import Fastify from 'fastify';
import { randomBytes } from 'node:crypto';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { coreRoutes, createGetAuthUser } from '../dist/routes/core.js';
import { hashPassword } from '../dist/auth/auth.js';
import { webRoutes } from '../dist/routes/web.js';
import { check, waitFor, withInternalBrowser } from './internal-browser.mjs';

const user = {
  id: '11111111-1111-4111-8111-111111111161',
  email: 's61-browser@example.invalid',
  role: 'CUSTOMER',
  password: 'S61_SYNTHETIC_BROWSER_PASSWORD',
};
const passwordHash = await hashPassword(user.password);
const secret = randomBytes(32).toString('hex');
let revocationWrites = 0;

const db = {
  async query(sql, params = []) {
    if (sql.includes('SELECT id, password_hash FROM users WHERE email = $1')) {
      return { rows: params[0] === user.email ? [{ id: user.id, password_hash: passwordHash }] : [], rowCount: 1 };
    }
    if (sql.includes('SELECT role FROM users WHERE id=$1 AND NOT EXISTS')) {
      return { rows: params[0] === user.id ? [{ role: user.role }] : [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO revoked_sessions')) {
      revocationWrites += 1;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('SELECT pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
    if (sql.includes('FROM niches')) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  },
  async transaction(operation) { return operation(db); },
};
const legalEnv = {
  LEGAL_IMPRINT_APPROVED: 'false',
  LEGAL_PRIVACY_APPROVED: 'false',
  PUBLIC_SIGNUP_APPROVED: 'false',
};
const app = Fastify({ logger: false });
app.register(coreRoutes, { db, secret, legalEnv });
app.register(webRoutes, { db, getAuthUser: createGetAuthUser(db, secret), publicDir: resolve('public'), legalEnv });

if (!process.env.CHROME_BIN) {
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser']) {
    try { await access(candidate); process.env.CHROME_BIN = candidate; break; } catch { /* try the next local browser */ }
  }
}

try {
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  await withInternalBrowser(base, async (browser) => {
    const { evaluate, go, keyboard, loginStatus, role } = browser;
    await go('/');
    await waitFor(() => browser.visible('#entry input[type=email]'), 'S61_LOGIN_FORM_NOT_READY');
    await evaluate("localStorage.setItem('token','S61_SYNTHETIC_LEGACY_PERSISTENT_TOKEN');location.reload()");
    await waitFor(async () => await browser.visible('#entry input[type=email]') && await evaluate("localStorage.getItem('token')===null"), 'S61_LEGACY_PERSISTENT_TOKEN_NOT_REMOVED');
    await evaluate("document.querySelector('#entry input[type=email]').focus();true");
    await keyboard('Tab');
    check(await evaluate("document.activeElement.matches('#entry input[type=password]')"), 'S61_EMAIL_TO_PASSWORD_FOCUS_ORDER');
    await keyboard('Tab');
    check(await evaluate("document.activeElement.matches('#entry button[type=submit]')"), 'S61_PASSWORD_TO_SUBMIT_FOCUS_ORDER');

    await evaluate("(()=>{const f=document.querySelector('#entry form');f.querySelector('input[type=email]').value=" + JSON.stringify(user.email) + ";f.querySelector('input[type=password]').value='S61_SYNTHETIC_WRONG_PASSWORD';f.querySelector('input[type=password]').focus();return true})()");
    await keyboard('Enter');
    await waitFor(() => loginStatus() === 401, 'S61_WRONG_PASSWORD_HTTP_NOT_401');
    await waitFor(() => evaluate("document.getElementById('msg').textContent.includes('E-Mail oder Passwort ist falsch')"), 'S61_LOGIN_ERROR_NOT_ANNOUNCED');
    check(await evaluate("document.activeElement.id==='msg'"), 'S61_LOGIN_ERROR_FOCUS_NOT_ANNOUNCED');
    check(await evaluate("sessionStorage.getItem('token')===null&&localStorage.getItem('token')===null"), 'S61_FAILED_LOGIN_STORED_TOKEN');

    await evaluate("(()=>{const f=document.querySelector('#entry form');f.querySelector('input[type=email]').value=" + JSON.stringify(user.email) + ";f.querySelector('input[type=password]').value=" + JSON.stringify(user.password) + ";f.querySelector('input[type=password]').focus();return true})()");
    await keyboard('Enter');
    await waitFor(() => loginStatus() === 200, 'S61_KEYBOARD_LOGIN_HTTP_NOT_200');
    await waitFor(() => evaluate("!document.getElementById('logout').hidden"), 'S61_LOGIN_NOT_VISIBLE');
    check(await role() === user.role, 'S61_AUTHENTICATED_ROLE_WRONG');
    const storageProof = await evaluate("(()=>{const t=sessionStorage.getItem('token');return {sessionOnly:!!t&&localStorage.getItem('token')===null,notInDom:!!t&&!document.documentElement.outerHTML.includes(t)&&!document.body.innerText.includes(t),notInUrl:!!t&&!location.href.includes(t)&&!location.search.includes(t)&&!location.hash.includes(t)}})()");
    check(storageProof?.sessionOnly, 'S61_TOKEN_NOT_SESSION_SCOPED');
    check(storageProof?.notInDom, 'S61_TOKEN_IN_DOM');
    check(storageProof?.notInUrl, 'S61_TOKEN_IN_URL');

    await evaluate("document.getElementById('logout').focus();true");
    await keyboard('Enter');
    await waitFor(() => evaluate("document.getElementById('msg').dataset.logoutStatus==='confirmed'"), 'S61_KEYBOARD_LOGOUT_NOT_CONFIRMED');
    check(await evaluate("sessionStorage.getItem('token')===null&&localStorage.getItem('token')===null"), 'S61_LOGOUT_TOKEN_RETAINED');
    check(await evaluate("document.activeElement.matches('h1,h2')"), 'S61_LOGOUT_FOCUS_NOT_RESTORED');
  });
  check(revocationWrites === 1, 'S61_SERVER_REVOCATION_WRITE_COUNT_WRONG');
  console.log('PASS S61 real loopback Chromium: keyboard focus and Enter login/logout; synthetic bad-password 401, successful role, session-only token absent from DOM/URL/localStorage, confirmed server revocation.');
} finally {
  await app.close();
}
