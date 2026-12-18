import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from './session-auth.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';

process.env.NODE_ENV = 'test';

const TEST_SECRET = 'session-auth-test-secret-32-chars-min';

interface BootedApp {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startApp(db: ReturnType<typeof bootstrapCoreV2Database>): Promise<BootedApp> {
  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, { sessionSecret: TEST_SECRET });
  app.use('/api/v2', v2Router);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/v2`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function setCookies(res: Response): string[] {
  const raw = res.headers.getSetCookie?.() ?? [];
  if (raw.length > 0) return raw;
  const combined = res.headers.get('set-cookie') ?? '';
  return combined ? combined.split(/,(?=[^;,]+=)/) : [];
}

function cookieValue(cookies: readonly string[], name: string): string | null {
  const line = cookies.find((c) => c.startsWith(`${name}=`));
  if (!line) return null;
  return decodeURIComponent(line.slice(name.length + 1).split(';')[0]);
}

interface LoginResult {
  token: string;
  csrfToken: string;
  cookies: string[];
  sessionCookie: string;
  csrfCookie: string;
}

async function login(
  baseUrl: string,
  username: string,
  password: string
): Promise<LoginResult> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (res.status !== 200) {
    throw new Error(`login failed for ${username}: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { token: string; csrfToken?: string };
  const cookies = setCookies(res);
  return {
    token: data.token,
    csrfToken: data.csrfToken ?? '',
    cookies,
    sessionCookie: cookieValue(cookies, SESSION_COOKIE_NAME) ?? '',
    csrfCookie: cookieValue(cookies, CSRF_COOKIE_NAME) ?? '',
  };
}

function cookieHeader(login: LoginResult): string {
  return `${SESSION_COOKIE_NAME}=${login.sessionCookie}; ${CSRF_COOKIE_NAME}=${login.csrfCookie}`;
}

test('FIN-008: deactivated user token is rejected on protected endpoints (401)', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const { baseUrl, close } = await startApp(db);
  try {
    const stale = await login(baseUrl, 'reception', 'helys2026');

    db.prepare(`UPDATE users SET is_active = 0 WHERE username = 'reception'`).run();

    const me = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${stale.token}` },
    });
    assert.equal(me.status, 401, 'desactive user must get 401 on /auth/me');

    const bootstrap = await fetch(`${baseUrl}/core/bootstrap`, {
      headers: { Authorization: `Bearer ${stale.token}` },
    });
    assert.equal(bootstrap.status, 401, 'desactivated user must get 401 on /core/bootstrap');

    const session = await fetch(`${baseUrl}/auth/session`, {
      headers: { Authorization: `Bearer ${stale.token}` },
    });
    assert.equal(session.status, 401, 'desactivated user must get 401 on /auth/session');
  } finally {
    await close();
    db.close();
  }
});

test('FIN-008: role change is honoured on the existing token (403 on old role rights)', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const { baseUrl, close } = await startApp(db);
  try {
    const stale = await login(baseUrl, 'manager', 'helys2026');

    // manager is MANAGER: /staff is allowed. Demote to HOUSEKEEPING without re-login.
    db.prepare(`UPDATE users SET role = 'HOUSEKEEPING' WHERE username = 'manager'`).run();

    const staff = await fetch(`${baseUrl}/staff`, {
      headers: { Authorization: `Bearer ${stale.token}` },
    });
    assert.equal(staff.status, 403, 'role change must revoke the old role on the same token');

    const me = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${stale.token}` },
    });
    assert.equal(me.status, 200);
    const body = (await me.json()) as { user: { role: string } };
    assert.equal(body.user.role, 'HOUSEKEEPING', '/auth/me must report the database role');
  } finally {
    await close();
    db.close();
  }
});

test('FIN-008: deactivated account session cookie is rejected too', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const { baseUrl, close } = await startApp(db);
  try {
    const stale = await login(baseUrl, 'auditor', 'helys2026');
    db.prepare(`UPDATE users SET is_active = 0 WHERE username = 'auditor'`).run();

    const res = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: cookieHeader(stale) },
    });
    assert.equal(res.status, 401);
  } finally {
    await close();
    db.close();
  }
});

test('FIN-027: session cookie is Secure + HttpOnly + SameSite=Lax in production', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  db.prepare(`UPDATE users SET password_hash = ? WHERE username = 'manager'`).run(
    hashManagerPin('Str0ng-Passw0rd!')
  );

  const { baseUrl, close } = await startApp(db);
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'manager', password: 'Str0ng-Passw0rd!' }),
    });
    assert.equal(res.status, 200);
    const cookies = setCookies(res);

    const sessionLine = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
    assert.ok(sessionLine, 'session cookie must be set');
    assert.match(sessionLine, /;\s*Secure/i, 'session cookie must carry Secure in production');
    assert.match(sessionLine, /HttpOnly/i, 'session cookie must be HttpOnly');
    assert.match(sessionLine, /SameSite=Lax/i, 'session cookie must be SameSite=Lax');

    const csrfLine = cookies.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`));
    assert.ok(csrfLine, 'CSRF cookie must be set');
    assert.match(csrfLine, /SameSite=Strict/i, 'CSRF cookie must be SameSite=Strict');
    assert.match(csrfLine, /Secure/i, 'CSRF cookie must be Secure in production');
    assert.ok(!/HttpOnly/i.test(csrfLine), 'CSRF cookie must be readable by JavaScript (double-submit)');
  } finally {
    process.env.NODE_ENV = previousEnv;
    await close();
    db.close();
  }
});

test('FIN-027: cookie-authenticated mutation requires a matching double-submit CSRF token', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const { baseUrl, close } = await startApp(db);
  try {
    const auth = await login(baseUrl, 'reception', 'helys2026');
    assert.ok(auth.csrfToken, 'login must expose a CSRF token');
    assert.equal(auth.csrfCookie, auth.csrfToken, 'CSRF cookie and body token must match (double-submit)');

    const patchPassword = (headers: Record<string, string>) =>
      fetch(`${baseUrl}/auth/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ currentPassword: 'helys2026', newPassword: 'BrandNewPass123!' }),
      });

    // 1. Cookie-only mutation, no CSRF header -> 403
    const noToken = await patchPassword({ Cookie: cookieHeader(auth) });
    assert.equal(noToken.status, 403, 'cookie mutation without CSRF token must be 403');
    assert.match(String(noToken.headers.get('content-type')), /application\/json/);

    // 2. Cookie + wrong CSRF token -> 403
    const wrongToken = await patchPassword({
      Cookie: cookieHeader(auth),
      [CSRF_HEADER_NAME]: 'not-the-right-token',
    });
    assert.equal(wrongToken.status, 403, 'cookie mutation with a wrong CSRF token must be 403');

    // 3. Cookie + matching double-submit token -> 200
    const ok = await patchPassword({
      Cookie: cookieHeader(auth),
      [CSRF_HEADER_NAME]: auth.csrfToken,
    });
    assert.equal(ok.status, 200, 'cookie mutation with the double-submit token must succeed');

    // 4. Old Bearer token is revoked after password change, fresh Bearer works without CSRF
    const staleBearer = await fetch(`${baseUrl}/auth/password`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ currentPassword: 'BrandNewPass123!', newPassword: 'AnotherPass456!' }),
    });
    assert.equal(staleBearer.status, 401, 'old bearer token must be revoked after password change');

    const freshAuth = await login(baseUrl, 'reception', 'BrandNewPass123!');
    const bearer = await fetch(`${baseUrl}/auth/password`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freshAuth.token}`,
      },
      body: JSON.stringify({ currentPassword: 'BrandNewPass123!', newPassword: 'AnotherPass456!' }),
    });
    assert.equal(bearer.status, 200, 'bearer mutations must not require CSRF');
  } finally {
    await close();
    db.close();
  }
});