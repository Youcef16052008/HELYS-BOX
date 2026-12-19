import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import { getUserTokenVersion } from './token-revocation.ts';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  readCookie,
  safeEqualStrings,
} from './session-token.ts';
import type { SessionSigner, SessionTokenPayload } from './session-token.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface AuthedRequest extends Request {
  actor?: ActorContext;
}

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
