import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { UserRole } from '../../core/operations/types.ts';

export const SESSION_COOKIE_NAME = 'helys_v2_session';
export const CSRF_COOKIE_NAME = 'helys_v2_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SHORT_SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const VALID_ROLES = new Set<UserRole>(['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR']);
const MIN_SESSION_SECRET_LENGTH = 32;

export type CookieSameSite = 'Lax' | 'Strict';

export interface CookiePolicy {
  /** Secure flag on session/CSRF cookies: on in production (HTTPS deployment). */
  readonly secure: boolean;
  readonly sessionSameSite: CookieSameSite;
  readonly csrfSameSite: CookieSameSite;
}

/**
 * FIN-027: cookies are Secure whenever the process runs in production (HTTPS
 * deployment). HELYS_COOKIE_SECURE=0 is the explicit escape hatch for an
 * HTTP-only LAN deployment that cannot terminate TLS; it is never the default.
 */
export function resolveCookiePolicy(env: NodeJS.ProcessEnv = process.env, req?: Request): CookiePolicy {
  const override = env.HELYS_COOKIE_SECURE?.trim().toLowerCase();
  let secure: boolean;
  if (override === '0' || override === 'false') secure = false;
  else if (override === '1' || override === 'true') secure = true;
  else secure = env.NODE_ENV === 'production' || Boolean(req?.secure);

  return {
    secure,
    sessionSameSite: 'Lax',
    // CSRF cookie is never sent on a cross-site request: it only matters for
    // same-origin XHR, so Strict is the correct setting here.
    csrfSameSite: 'Strict',
  };
}

interface CookieOptions {
  readonly maxAgeMs?: number;
  readonly httpOnly: boolean;
  readonly sameSite: CookieSameSite;
  readonly secure: boolean;
}

function serializeCookie(name: string, value: string, opts: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/'];
  if (opts.httpOnly) parts.push('HttpOnly');
  parts.push(`SameSite=${opts.sameSite}`);
  if (opts.secure) parts.push('Secure');
  if (opts.maxAgeMs !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAgeMs / 1000))}`);
  }
  return parts.join('; ');
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.header('cookie') ?? '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export function safeEqualStrings(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Issues the session cookie (HttpOnly) plus the double-submit CSRF cookie (readable). */
export function issueSessionCookies(
  res: Response,
  token: string,
  csrfToken: string,
  ttlMs: number,
  remember: boolean,
  policy: CookiePolicy
): void {
  res.setHeader('Set-Cookie', [
    serializeCookie(SESSION_COOKIE_NAME, token, {
      maxAgeMs: remember ? ttlMs : undefined,
      httpOnly: true,
      sameSite: policy.sessionSameSite,
      secure: policy.secure,
    }),
    serializeCookie(CSRF_COOKIE_NAME, csrfToken, {
      maxAgeMs: ttlMs,
      httpOnly: false,
      sameSite: policy.csrfSameSite,
      secure: policy.secure,
    }),
  ]);
}

export function clearSessionCookies(res: Response, policy: CookiePolicy): void {
  res.setHeader('Set-Cookie', [
    serializeCookie(SESSION_COOKIE_NAME, '', {
      maxAgeMs: 0,
      httpOnly: true,
      sameSite: policy.sessionSameSite,
      secure: policy.secure,
    }),
    serializeCookie(CSRF_COOKIE_NAME, '', {
      maxAgeMs: 0,
      httpOnly: false,
      sameSite: policy.csrfSameSite,
      secure: policy.secure,
    }),
  ]);
}

export interface SessionTokenPayload {
  readonly userId: number;
  readonly role: UserRole;
  readonly username: string;
  readonly fullName: string;
  readonly tv?: number;
  readonly exp: number;
}

export function resolveSessionSecret(explicit?: string): string {
  const isTest = process.env.NODE_ENV === 'test';
  const fromExplicit = explicit?.trim();
  if (fromExplicit) {
    if (!isTest && fromExplicit.length < MIN_SESSION_SECRET_LENGTH) {
      throw new Error(
        `HELYS_SECURITY: HELYS_SESSION_SECRET trop court (${fromExplicit.length} caracteres, minimum ${MIN_SESSION_SECRET_LENGTH}).`
      );
    }
    return fromExplicit;
  }

  const fromEnv = process.env.HELYS_SESSION_SECRET?.trim();
  if (fromEnv) {
    if (!isTest && fromEnv.length < MIN_SESSION_SECRET_LENGTH) {
      throw new Error(
        `HELYS_SECURITY: HELYS_SESSION_SECRET trop court (${fromEnv.length} caracteres, minimum ${MIN_SESSION_SECRET_LENGTH}).`
      );
    }
    return fromEnv;
  }

  if (isTest) {
    // Fallback reserve aux tests pour ne pas casser la suite existante.
    return 'test-helys-session-secret-32-chars-minimum!!';
  }

  throw new Error(
    'HELYS_SECURITY: HELYS_SESSION_SECRET absent. Definir une valeur aleatoire >= 32 caracteres avant demarrage.'
  );
}

export function createSessionSigner(secret?: string) {
  const key = resolveSessionSecret(secret);

  function sign(payload: Omit<SessionTokenPayload, 'exp'>, ttlMs = SESSION_TTL_MS): string {
    const body: SessionTokenPayload = { ...payload, exp: Date.now() + ttlMs };
    const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
    const sig = createHmac('sha256', key).update(encoded, 'utf8').digest('base64url');
    return `${encoded}.${sig}`;
  }

  function verify(token: string | undefined | null): SessionTokenPayload | null {
    if (!token || !token.includes('.')) return null;
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expected = createHmac('sha256', key).update(encoded, 'utf8').digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
      if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
      if (!Number.isSafeInteger(parsed.userId) || !VALID_ROLES.has(parsed.role)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function extractFromRequest(req: Request): SessionTokenPayload | null {
    const authHeader = req.header('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      const bearer = verify(authHeader.slice(7).trim());
      if (bearer) return bearer;
    }
    const cookieHeader = req.header('cookie') ?? '';
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name === SESSION_COOKIE_NAME) {
        return verify(decodeURIComponent(part.slice(idx + 1).trim()));
      }
    }
    return null;
  }

  return { sign, verify, extractFromRequest };
}

export type SessionSigner = ReturnType<typeof createSessionSigner>;
