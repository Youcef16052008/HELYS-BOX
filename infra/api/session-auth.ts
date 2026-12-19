import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hashManagerPin, verifyManagerPin, verifyManagerPinAsync } from '../../core/ledger/accounting.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createBoundedRateLimiter, TRIVIAL_PINS } from './rate-limit.ts';
import {
  ensureAuthExtensions,
  listDeskOperators,
  readHotelStateSummary,
} from './auth-extensions.ts';
import type { PropertyStructureMode } from './auth-extensions.ts';
import { bumpUserTokenVersion, getUserTokenVersion } from './token-revocation.ts';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  SHORT_SESSION_TTL_MS,
  clearSessionCookies,
  issueSessionCookies,
  readCookie,
  resolveCookiePolicy,
} from './session-token.ts';
import type { SessionSigner } from './session-token.ts';
import {
  bindSignerDatabase,
  countExistingUsers,
  createAuthMiddleware,
} from './session-guards.ts';
import type { AuthedRequest } from './session-guards.ts';

export {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  createSessionSigner,
  resolveCookiePolicy,
  resolveSessionSecret,
} from './session-token.ts';
export type { CookiePolicy, CookieSameSite, SessionSigner, SessionTokenPayload } from './session-token.ts';
export {
  bindSignerDatabase,
  countExistingUsers,
  createAuthMiddleware,
  loadSessionUser,
  sendApiError,
} from './session-guards.ts';
export type { AuthedRequest, SessionUserRecord } from './session-guards.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PIN_RE = /^\d{4}$/;
const MIN_PASSWORD_LENGTH = 10;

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
         FROM users WHERE LOWER(username) = ? OR LOWER(COALESCE(email, '')) = ?`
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
         FROM users WHERE is_active = 1 AND (LOWER(username) = ? OR LOWER(COALESCE(operator_slot, '')) = ?)`
      )
      .get(operatorKey, operatorKey) as
      | { id: number; username: string; full_name: string; role: UserRole; desk_pin_hash: string | null; operator_slot: string | null; is_active: number }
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
    if (process.env.NODE_ENV !== 'test' && countExistingUsers(db) > 0) {
      res.status(403).json({
        error: 'REGISTRATION_CLOSED',
        message: 'Inscription publique fermee : un compte existe deja. La creation de comptes passe par la gestion d equipe (ADMIN/MANAGER).',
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
        `UPDATE hotel_state SET hotel_name = ?, structure_mode = ?, onboarding_pending = 1, updated_at = datetime('now') WHERE id = 1`
      ).run(hotelName, structureMode);
      const ins = db
        .prepare(
          `INSERT INTO users (username, email, password_hash, full_name, role, is_active) VALUES (?, ?, ?, ?, 'ADMIN', 1)`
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
      res.status(429).json({ error: 'TOO_MANY_ATTEMPTS', message: 'Trop de demandes de recuperation. Patientez quelques minutes.' });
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
      message: 'Demande enregistree. Aucun email sortant : la reinitialisation se fait sur place par un administrateur, ou depuis Parametres > Securite en connaissant le mot de passe actuel.',
    });
  });

  router.post('/auth/onboarding/complete', requireAuth, (req: AuthedRequest, res: Response) => {
    const rawMode = req.body?.structureMode ? String(req.body.structureMode).toUpperCase() : null;
    if (rawMode === 'SINGLE' || rawMode === 'MULTI') {
      db.prepare(`UPDATE hotel_state SET structure_mode = ?, onboarding_pending = 0, updated_at = datetime('now') WHERE id = 1`).run(rawMode);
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
    const row = payload
      ? (db.prepare(`SELECT id, username, full_name, role FROM users WHERE id = ? AND is_active = 1`).get(payload.userId) as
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
    res.json({ user: { id: row.id, username: row.username, fullName: row.full_name, role: row.role }, hotelState });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = db
      .prepare(`SELECT id, username, full_name, role FROM users WHERE id = ? AND is_active = 1`)
      .get(req.actor!.userId) as { id: number; username: string; full_name: string; role: UserRole } | undefined;
    if (!user) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Compte desactive ou introuvable.' });
      return;
    }
    res.json({ user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role }, hotelState: readHotelStateSummary(db) });
  });

  router.patch('/auth/password', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'MISSING_FIELDS', message: 'Mot de passe actuel et nouveau mot de passe requis.' });
      return;
    }
    if (newPassword.trim().length < MIN_PASSWORD_LENGTH || newPassword.length > 64) {
      res.status(400).json({ error: 'WEAK_PASSWORD', message: `Le mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} et 64 caracteres.` });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ error: 'SAME_PASSWORD', message: 'Le nouveau mot de passe doit differer de l actuel.' });
      return;
    }
    const row = db
      .prepare(`SELECT id, username, role, password_hash, is_active FROM users WHERE id = ?`)
      .get(actor.userId) as { id: number; username: string; role: UserRole; password_hash: string; is_active: number } | undefined;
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
