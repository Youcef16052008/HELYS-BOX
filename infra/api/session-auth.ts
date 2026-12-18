import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hashManagerPin, verifyManagerPin, verifyManagerPinAsync } from '../../core/ledger/accounting.ts';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import { insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createBoundedRateLimiter, TRIVIAL_PINS } from './rate-limit.ts';
import {
  ensureAuthExtensions,
  listDeskOperators,
  readHotelStateSummary,
} from './auth-extensions.ts';
import type { PropertyStructureMode } from './auth-extensions.ts';
import { bumpUserTokenVersion, getUserTokenVersion } from './token-revocation.ts';

export const SESSION_COOKIE_NAME = 'helys_v2_session';
export const CSRF_COOKIE_NAME = 'helys_v2_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SHORT_SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const VALID_ROLES = new Set<UserRole>(['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PIN_RE = /^\d{4}$/;
const MIN_PASSWORD_LENGTH = 10;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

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

function readCookie(req: Request, name: string): string | null {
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

function safeEqualStrings(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Issues the session cookie (HttpOnly) plus the double-submit CSRF cookie (readable). */
function issueSessionCookies(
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

function clearSessionCookies(res: Response, policy: CookiePolicy): void {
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

export interface AuthedRequest extends Request {
  actor?: ActorContext;
}

const MIN_SESSION_SECRET_LENGTH = 32;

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

export function sendApiError(res: Response, err: unknown): void {
  const message = err instanceof Error ? err.message : 'Erreur serveur.';
  const code = message.includes(':') ? message.split(':')[0].trim() : 'API_ERROR';
  let status = 422;
  if (message.includes('NOT_FOUND')) status = 404;
  else if (message.includes('FORBIDDEN')) status = 403;
  else if (message.includes('INVALID_')) status = 400;
  else if (
    message.includes('NO_AVAILABILITY') ||
    message.includes('DOUBLE_BOOKING') ||
    message.includes('CONFLICT') ||
    message.includes('CANNOT_')
  ) {
    status = 409;
  }
  res.status(status).json({ error: code, message });
}

export interface SessionUserRecord {
  readonly id: number;
  readonly username: string;
  readonly full_name: string;
  readonly role: UserRole;
  readonly is_active: number;
}

const SESSION_USER_COLUMNS = 'id, username, full_name, role, is_active';

/** Live user row — source of truth for the account state attached to a token. */
export function loadSessionUser(db: DatabaseSync, userId: number): SessionUserRecord | undefined {
  return db
    .prepare(`SELECT ${SESSION_USER_COLUMNS} FROM users WHERE id = ?`)
    .get(userId) as SessionUserRecord | undefined;
}

const signerDatabases = new WeakMap<SessionSigner, DatabaseSync>();
const baseExtractors = new WeakMap<SessionSigner, (req: Request) => SessionTokenPayload | null>();

/**
 * FIN-008: binds the user database to a signer so that every token extraction
 * re-reads the account. Deactivated/removed users stop working immediately and a
 * role change applies to the existing token (no stale role inside the JWT).
 * Must be called once per signer at wiring time (createSessionAuthRouter does it).
 */
export function bindSignerDatabase(signer: SessionSigner, db: DatabaseSync): void {
  if (signerDatabases.get(signer) === db) return;
  signerDatabases.set(signer, db);

  const base = baseExtractors.get(signer) ?? signer.extractFromRequest;
  baseExtractors.set(signer, base);

  signer.extractFromRequest = (req: Request): SessionTokenPayload | null => {
    const payload = base(req);
    if (!payload) return null;

    const row = loadSessionUser(db, payload.userId);
    if (!row || row.is_active !== 1) return null;
    if (typeof payload.tv === 'number' && payload.tv !== getUserTokenVersion(db, payload.userId)) return null;

    if (row.role === payload.role && row.username === payload.username && row.full_name === payload.fullName) {
      return payload;
    }

    // Claims are refreshed from the DB: role/name changes apply without re-login.
    return { ...payload, role: row.role, username: row.username, fullName: row.full_name };
  };
}

export function createAuthMiddleware(signer: SessionSigner, db?: DatabaseSync) {
  if (db) bindSignerDatabase(signer, db);

  /** Bearer is not an ambient credential; cookies are -> they need CSRF on mutations. */
  const credentialSource = (req: Request): 'bearer' | 'cookie' | null => {
    const authHeader = req.header('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      if (signer.verify(authHeader.slice(7).trim())) return 'bearer';
    }
    return readCookie(req, SESSION_COOKIE_NAME) ? 'cookie' : null;
  };

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const payload = signer.extractFromRequest(req);
    if (!payload) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Session expiree, desactivee ou absente.' });
      return;
    }

    req.actor = {
      userId: payload.userId,
      role: payload.role,
      fullName: payload.fullName,
    };

    // FIN-027: cookie-authenticated mutations must carry the double-submit CSRF token.
    // Bearer tokens are explicit credentials and are not subject to CSRF.
    if (!SAFE_METHODS.has(req.method) && credentialSource(req) === 'cookie') {
      const header = req.header(CSRF_HEADER_NAME) ?? '';
      const cookie = readCookie(req, CSRF_COOKIE_NAME) ?? '';
      if (!header || !cookie || !safeEqualStrings(header, cookie)) {
        res.status(403).json({
          error: header ? 'CSRF_TOKEN_INVALID' : 'CSRF_TOKEN_MISSING',
          message: `Mutation refusee : jeton CSRF manquant ou invalide (en-tete ${CSRF_HEADER_NAME}).`,
        });
        return;
      }
    }

    next();
  };

  const requireRoles =
    (...allowed: readonly UserRole[]) =>
    (req: AuthedRequest, res: Response, next: NextFunction): void => {
      if (!req.actor || !allowed.includes(req.actor.role)) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Acces refuse pour ce role.' });
        return;
      }
      next();
    };

  return { requireAuth, requireRoles };
}

/** Nombre de comptes reellement presents (garde d'inscription publique). */
export function countExistingUsers(db: DatabaseSync): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number } | undefined;
  return row?.n ?? 0;
}

export function createSessionAuthRouter(db: DatabaseSync, signer: SessionSigner): Router {
  // FIN-008: every token extracted from now on is re-validated against the DB.
  bindSignerDatabase(signer, db);
  ensureAuthExtensions(db);
  const router = Router();
  const { requireAuth } = createAuthMiddleware(signer);

  // Sliding-window bounded brute-force protection for PIN, login & recovery
  const RATE_WINDOW_MS = 5 * 60 * 1000;
  const MAX_FAILURES = 10;
  const limiter = createBoundedRateLimiter(RATE_WINDOW_MS, MAX_FAILURES);
  const isThrottled = (bucket: string) => limiter.isThrottled(bucket);
  const recordFailure = (bucket: string) => limiter.record(bucket);
  const clearFailures = (bucket: string) => limiter.clear(bucket);

  router.get('/auth/operators', (_req: Request, res: Response) => {
    res.json({ operators: listDeskOperators(db) });
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    const identifier = String(req.body?.username ?? req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const remember = req.body?.remember !== false;
    const bucket = `login:${req.ip ?? 'local'}:${identifier}`;

    if (isThrottled(bucket)) {
      res.status(429).json({
        error: 'TOO_MANY_ATTEMPTS',
        message: 'Trop de tentatives. Veuillez patienter quelques minutes.',
      });
      return;
    }

    if (!identifier || !password) {
      res.status(400).json({ error: 'INVALID_CREDENTIALS', message: 'Identifiant et mot de passe requis.' });
      return;
    }

    if (process.env.NODE_ENV !== 'test' && password === 'helys2026') {
      recordFailure(bucket);
      res.status(401).json({
        error: 'DEFAULT_CREDENTIALS_BLOCKED',
        message: 'Mot de passe par defaut interdit en production. Definir un mot de passe propre.',
      });
      return;
    }

    const user = db
      .prepare(
        `SELECT id, username, password_hash, full_name, role, is_active
         FROM users
         WHERE LOWER(username) = ? OR LOWER(COALESCE(email, '')) = ?`
      )
      .get(identifier, identifier) as
      | { id: number; username: string; password_hash: string; full_name: string; role: UserRole; is_active: number }
      | undefined;

    if (!user || user.is_active !== 1 || !(await verifyManagerPinAsync(password, user.password_hash))) {
      recordFailure(bucket);
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Identifiants invalides.' });
      return;
    }

    clearFailures(bucket);
    const ttlMs = remember ? SESSION_TTL_MS : SHORT_SESSION_TTL_MS;
    const token = signer.sign(
      { userId: user.id, role: user.role, username: user.username, fullName: user.full_name, tv: getUserTokenVersion(db, user.id) },
      ttlMs
    );
    const csrfToken = randomBytes(32).toString('base64url');

    insertAuditLog(db, {
      entityType: 'auth_session',
      entityId: user.id,
      action: 'AUTH_LOGIN',
      userId: user.id,
      payload: { method: 'password', remember },
    });

    issueSessionCookies(res, token, csrfToken, ttlMs, remember, resolveCookiePolicy(process.env, req));
    res.json({
      token,
      csrfToken,
      user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role },
      hotelState: readHotelStateSummary(db),
    });
  });

  router.post('/auth/pin', async (req: Request, res: Response) => {
    const operatorKey = String(req.body?.operator ?? '').trim().toLowerCase();
    const pin = String(req.body?.pin ?? '').trim();
    const bucket = `pin:${req.ip ?? 'local'}:${operatorKey}`;

    if (isThrottled(bucket)) {
      res.status(429).json({
        error: 'TOO_MANY_ATTEMPTS',
        message: 'Poste temporairement verrouille apres trop de tentatives PIN.',
      });
      return;
    }

    if (!operatorKey || !PIN_RE.test(pin)) {
      res.status(400).json({ error: 'INVALID_PIN', message: 'Operateur et code PIN 4 chiffres requis.' });
      return;
    }

    if (process.env.NODE_ENV !== 'test' && TRIVIAL_PINS.has(pin)) {
      recordFailure(bucket);
      res.status(401).json({
        error: 'DEFAULT_PIN_BLOCKED',
        message: 'PIN par defaut interdit en production. Definir un PIN operateur propre.',
      });
      return;
    }

    const user = db
      .prepare(
        `SELECT id, username, full_name, role, desk_pin_hash, operator_slot, is_active
         FROM users
         WHERE is_active = 1 AND (LOWER(username) = ? OR LOWER(COALESCE(operator_slot, '')) = ?)`
      )
      .get(operatorKey, operatorKey) as
      | {
          id: number;
          username: string;
          full_name: string;
          role: UserRole;
          desk_pin_hash: string | null;
          operator_slot: string | null;
          is_active: number;
        }
      | undefined;

    if (!user || !(await verifyManagerPinAsync(pin, user.desk_pin_hash))) {
      recordFailure(bucket);
      res.status(401).json({ error: 'INVALID_PIN', message: 'Code PIN operateur invalide.' });
      return;
    }

    clearFailures(bucket);
    const token = signer.sign(
      { userId: user.id, role: user.role, username: user.username, fullName: user.full_name, tv: getUserTokenVersion(db, user.id) },
      SHORT_SESSION_TTL_MS
    );
    const csrfToken = randomBytes(32).toString('base64url');

    insertAuditLog(db, {
      entityType: 'auth_session',
      entityId: user.id,
      action: 'AUTH_PIN_SWITCH',
      userId: user.id,
      payload: { operatorSlot: user.operator_slot, role: user.role },
    });

    issueSessionCookies(res, token, csrfToken, SHORT_SESSION_TTL_MS, false, resolveCookiePolicy());
    res.json({
      token,
      csrfToken,
      user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role },
      hotelState: readHotelStateSummary(db),
    });
  });

  router.post('/auth/register', (req: Request, res: Response) => {
    // Faille fermee : hors test, l'inscription publique est interdite des qu'un compte existe.
    // Sans cette garde, n'importe qui sur le LAN s'ouvre un compte ADMIN anonyme.
    if (process.env.NODE_ENV !== 'test' && countExistingUsers(db) > 0) {
      res.status(403).json({
        error: 'REGISTRATION_CLOSED',
        message:
          'Inscription publique fermee : un compte existe deja. La creation de comptes passe par la gestion d equipe (ADMIN/MANAGER).',
      });
      return;
    }

    const hotelName = String(req.body?.hotelName ?? '').trim();
    const rawMode = String(req.body?.structureMode ?? 'SINGLE').trim().toUpperCase();
    const structureMode: PropertyStructureMode = rawMode === 'MULTI' ? 'MULTI' : 'SINGLE';
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (hotelName.length < 2 || hotelName.length > 120) {
      res.status(400).json({ error: 'INVALID_HOTEL_NAME', message: 'Nom de l etablissement requis (2 a 120 caracteres).' });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'INVALID_EMAIL', message: 'Adresse email professionnelle invalide.' });
      return;
    }
    if (password.length < 10 || password.length > 64) {
      res.status(400).json({ error: 'WEAK_PASSWORD', message: 'Le mot de passe doit contenir entre 10 et 64 caracteres.' });
      return;
    }

    const existing = db
      .prepare(`SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(COALESCE(email, '')) = ?`)
      .get(email, email) as { id: number } | undefined;

    if (existing) {
      res.status(409).json({ error: 'ACCOUNT_EXISTS', message: 'Un compte existe deja pour cette adresse email.' });
      return;
    }

    const passwordHash = hashManagerPin(password);
    const fullName = `${hotelName} — Direction`;

    const created = withTransaction(db, () => {
      db.prepare(
        `UPDATE hotel_state
         SET hotel_name = ?, structure_mode = ?, onboarding_pending = 1, updated_at = datetime('now')
         WHERE id = 1`
      ).run(hotelName, structureMode);

      const ins = db
        .prepare(
          `INSERT INTO users (username, email, password_hash, full_name, role, is_active)
           VALUES (?, ?, ?, ?, 'ADMIN', 1)`
        )
        .run(email, email, passwordHash, fullName);

      const userId = Number(ins.lastInsertRowid);
      insertAuditLog(db, {
        entityType: 'hotel_state',
        entityId: 1,
        action: 'PROPERTY_REGISTER',
        userId,
        payload: { hotelName, structureMode, email },
      });

      return { id: userId, username: email, fullName, role: 'ADMIN' as UserRole };
    });

    const token = signer.sign(
      { userId: created.id, role: created.role, username: created.username, fullName: created.fullName, tv: getUserTokenVersion(db, created.id) },
      SESSION_TTL_MS
    );
    const csrfToken = randomBytes(32).toString('base64url');

    issueSessionCookies(res, token, csrfToken, SESSION_TTL_MS, true, resolveCookiePolicy());
    res.status(201).json({
      token,
      csrfToken,
      user: created,
      hotelState: readHotelStateSummary(db),
      onboarding: { pending: true, structureMode, hotelName },
    });
  });

  router.post('/auth/recovery', (req: Request, res: Response) => {
    const recBucket = `recovery:${req.ip ?? 'local'}`;
    if (isThrottled(recBucket)) {
      res.status(429).json({
        error: 'TOO_MANY_ATTEMPTS',
        message: 'Trop de demandes de recuperation. Patientez quelques minutes.',
      });
      return;
    }
    recordFailure(recBucket);
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'INVALID_EMAIL', message: 'Adresse email professionnelle invalide.' });
      return;
    }

    const user = db
      .prepare(`SELECT id FROM users WHERE is_active = 1 AND (LOWER(COALESCE(email, '')) = ? OR LOWER(username) = ?)`)
      .get(email, email) as { id: number } | undefined;

    if (user) {
      insertAuditLog(db, {
        entityType: 'auth_recovery',
        entityId: user.id,
        action: 'AUTH_RECOVERY_REQUEST',
        userId: user.id,
        payload: { email },
      });
    }

    res.json({
      ok: true,
      message:
        'Demande enregistree. Aucun email sortant : la reinitialisation se fait sur place par un administrateur, ou depuis Parametres > Securite en connaissant le mot de passe actuel.',
    });
  });

  router.post('/auth/onboarding/complete', requireAuth, (req: AuthedRequest, res: Response) => {
    const rawMode = req.body?.structureMode ? String(req.body.structureMode).toUpperCase() : null;
    if (rawMode === 'SINGLE' || rawMode === 'MULTI') {
      db.prepare(`UPDATE hotel_state SET structure_mode = ?, onboarding_pending = 0, updated_at = datetime('now') WHERE id = 1`).run(
        rawMode
      );
    } else {
      db.prepare(`UPDATE hotel_state SET onboarding_pending = 0, updated_at = datetime('now') WHERE id = 1`).run();
    }
    insertAuditLog(db, {
      entityType: 'hotel_state',
      entityId: 1,
      action: 'ONBOARDING_HANDOFF_COMPLETE',
      userId: req.actor!.userId,
      payload: { structureMode: rawMode ?? readHotelStateSummary(db).structureMode },
    });
    res.json({ ok: true, hotelState: readHotelStateSummary(db) });
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    const payload = signer.extractFromRequest(req);
    if (payload) bumpUserTokenVersion(db, payload.userId);
    clearSessionCookies(res, resolveCookiePolicy());
    res.json({ ok: true });
  });

  router.get('/auth/session', (req: Request, res: Response) => {
    const payload = signer.extractFromRequest(req);
    const hotelState = readHotelStateSummary(db);
    // /auth/session is unauthenticated by design (it is the bootstrap probe), so it
    // re-reads the account itself: a revoked/deactivated session must not look valid.
    const row = payload
      ? (db
          .prepare(`SELECT id, username, full_name, role FROM users WHERE id = ? AND is_active = 1`)
          .get(payload.userId) as
          | { id: number; username: string; full_name: string; role: UserRole }
          | undefined)
      : undefined;

    if (!row) {
      const hasCredential =
        Boolean(req.header('authorization')?.toLowerCase().startsWith('bearer ')) ||
        readCookie(req, SESSION_COOKIE_NAME) !== null;
      if (hasCredential) {
        res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Session invalide, expiree ou compte desactive.' });
        return;
      }
      res.json({ user: null, hotelState });
      return;
    }

    res.json({
      user: { id: row.id, username: row.username, fullName: row.full_name, role: row.role },
      hotelState,
    });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = db
      .prepare(`SELECT id, username, full_name, role FROM users WHERE id = ? AND is_active = 1`)
      .get(req.actor!.userId) as { id: number; username: string; full_name: string; role: UserRole } | undefined;
    if (!user) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Compte desactive ou introuvable.' });
      return;
    }
    res.json({
      user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role },
      hotelState: readHotelStateSummary(db),
    });
  });

  // Changement de mot de passe de SON PROPRE compte, quel que soit le role.
  // Indispensable hors-ligne : sans email sortant, un manager qui oublie son mot de passe
  // n'a aucun autre moyen de reprendre la main sur l'installation.
  router.patch('/auth/password', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (!currentPassword || !newPassword) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        message: 'Mot de passe actuel et nouveau mot de passe requis.',
      });
      return;
    }
    if (newPassword.trim().length < MIN_PASSWORD_LENGTH || newPassword.length > 64) {
      res.status(400).json({
        error: 'WEAK_PASSWORD',
        message: `Le mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} et 64 caracteres.`,
      });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({
        error: 'SAME_PASSWORD',
        message: 'Le nouveau mot de passe doit differer de l actuel.',
      });
      return;
    }

    const row = db
      .prepare(`SELECT id, username, role, password_hash, is_active FROM users WHERE id = ?`)
      .get(actor.userId) as
      | { id: number; username: string; role: UserRole; password_hash: string; is_active: number }
      | undefined;

    if (!row || row.is_active !== 1) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Compte introuvable ou desactive.' });
      return;
    }
    if (!verifyManagerPin(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'INVALID_CURRENT_PASSWORD', message: 'Mot de passe actuel incorrect.' });
      return;
    }

    const passwordHash = hashManagerPin(newPassword);
    withTransaction(db, () => {
      db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(passwordHash, row.id);
      bumpUserTokenVersion(db, row.id);
      insertAuditLog(db, {
        entityType: 'users',
        entityId: row.id,
        action: 'AUTH_PASSWORD_CHANGED',
        userId: row.id,
        payload: { username: row.username, role: row.role, selfService: true },
      });
    });

    res.json({ ok: true });
  });

  return router;
}
