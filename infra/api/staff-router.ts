import { Router } from 'express';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { hasColumn, hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createAuthMiddleware } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { ensureAuthExtensions } from './auth-extensions.ts';
import { bumpUserTokenVersion } from './token-revocation.ts';

/**
 * Gestion minimale de l'equipe en production (ADMIN / MANAGER).
 *
 * Raison d'etre : en `HELYS_SEED_MODE=production`, la base ne contient qu'un compte
 * MANAGER. Sans ce routeur, aucun moyen de creer RECEPTION / HOUSEKEEPING / AUDITOR
 * -> blocage au Jour 1 chez le pilote.
 *
 * Regles verrouillees ici :
 * - RBAC strict : ADMIN + MANAGER uniquement (401 anonyme, 403 autres roles).
 * - Un MANAGER ne peut pas creer de MANAGER ni toucher a un ADMIN (anti-escalade).
 * - Mot de passe individuel : minimum 10 caracteres, refus de `helys2026` hors test.
 * - Chaque creation / activation / reset est journalisee dans `audit_logs`.
 * - Jamais de hash de mot de passe renvoye par l'API.
 */

const STAFF_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR'];
const MANAGER_CREATABLE_ROLES: readonly UserRole[] = ['RECEPTION', 'HOUSEKEEPING', 'AUDITOR'];
const ADMIN_CREATABLE_ROLES: readonly UserRole[] = [
  'MANAGER',
  'RECEPTION',
  'HOUSEKEEPING',
  'AUDITOR',
];

/** Mot de passe de demonstration interdit hors NODE_ENV=test. */
const FORBIDDEN_DEFAULT_PASSWORD = 'helys2026';
const MIN_STAFF_PASSWORD_LENGTH = 10;
const MAX_STAFF_PASSWORD_LENGTH = 64;

export interface StaffMember {
  readonly id: number;
  readonly username: string;
  readonly email: string | null;
  readonly fullName: string;
  readonly role: UserRole;
  readonly cashierNo: number | null;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface StaffRouterOptions {
  /** Force la reponse ivre de tout hash (defaut : jamais de hash). */
  readonly now?: () => Date;
}

function toStaffMember(row: {
  id: number;
  username: string;
  email: string | null;
  full_name: string;
  role: UserRole;
  cashier_no: number | null;
  is_active: number;
  created_at: string;
}): StaffMember {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    cashierNo: row.cashier_no,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
  };
}

function normalizeRoleInput(value: unknown): UserRole | null {
  const role = String(value ?? '').trim().toUpperCase();
  return (STAFF_ROLES as readonly string[]).includes(role) ? (role as UserRole) : null;
}

/** Valide un mot de passe de compte staff et renvoie le motif de refus eventuel. */
export function validateStaffPassword(password: string): string | null {
  if (password.length < MIN_STAFF_PASSWORD_LENGTH) {
    return `Le mot de passe doit contenir au moins ${MIN_STAFF_PASSWORD_LENGTH} caracteres.`;
  }
  if (password.length > MAX_STAFF_PASSWORD_LENGTH) {
    return `Le mot de passe ne peut pas depasser ${MAX_STAFF_PASSWORD_LENGTH} caracteres.`;
  }
  if (process.env.NODE_ENV !== 'test' && password.trim().toLowerCase() === FORBIDDEN_DEFAULT_PASSWORD) {
    return 'Mot de passe par defaut interdit : choisir un mot de passe propre a ce compte.';
  }
  return null;
}

function readStaffRow(db: DatabaseSync, id: number) {
  return db
    .prepare(
      `SELECT id, username, email, full_name, role, cashier_no, is_active, created_at
       FROM users WHERE id = ?`
    )
    .get(id) as
    | {
        id: number;
        username: string;
        email: string | null;
        full_name: string;
        role: UserRole;
        cashier_no: number | null;
        is_active: number;
        created_at: string;
      }
    | undefined;
}

export function createStaffRouter(db: DatabaseSync, signer: SessionSigner, _options?: StaffRouterOptions): Router {
  ensureAuthExtensions(db);
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);
  const hasEmail = hasColumn(db, 'users', 'email');

  router.get(
    '/staff',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (_req: Request, res: Response) => {
      const rows = db
        .prepare(
          `SELECT id, username, ${hasEmail ? 'email' : 'NULL AS email'},
                  full_name, role, cashier_no, is_active, created_at
           FROM users
           ORDER BY CASE role
                      WHEN 'ADMIN' THEN 0
                      WHEN 'MANAGER' THEN 1
                      WHEN 'RECEPTION' THEN 2
                      WHEN 'AUDITOR' THEN 3
                      ELSE 4
                    END, id ASC`
        )
        .all() as Array<{
        id: number;
        username: string;
        email: string | null;
        full_name: string;
        role: UserRole;
        cashier_no: number | null;
        is_active: number;
        created_at: string;
      }>;
      res.json({ staff: rows.map(toStaffMember) });
    }
  );

  router.post(
    '/staff',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.actor!;
      const fullName = String(req.body?.fullName ?? req.body?.name ?? '').trim();
      const rawUsername = String(req.body?.username ?? req.body?.email ?? '').trim();
      const password = String(req.body?.password ?? '');
      const role = normalizeRoleInput(req.body?.role);

      if (fullName.length < 2 || fullName.length > 120) {
        res.status(400).json({
          error: 'INVALID_FULL_NAME',
          message: 'Nom complet requis (2 a 120 caracteres).',
        });
        return;
      }
      if (rawUsername.length < 3 || rawUsername.length > 120) {
        res.status(400).json({
          error: 'INVALID_USERNAME',
          message: 'Identifiant requis (3 a 120 caracteres).',
        });
        return;
      }
      if (!role) {
        res.status(400).json({
          error: 'INVALID_ROLE',
          message: 'Role invalide. Valeurs acceptees : RECEPTION, HOUSEKEEPING, AUDITOR, MANAGER.',
        });
        return;
      }
      if (role === 'ADMIN') {
        res.status(403).json({
          error: 'ROLE_NOT_CREATABLE',
          message: 'La creation d un compte ADMIN est interdite par cette route.',
        });
        return;
      }
      // Anti-escalade : un MANAGER ne cree que des roles operationnels.
      if (actor.role === 'MANAGER' && !MANAGER_CREATABLE_ROLES.includes(role)) {
        res.status(403).json({
          error: 'ROLE_NOT_ALLOWED_FOR_MANAGER',
          message: 'Un MANAGER ne peut creer que RECEPTION, HOUSEKEEPING ou AUDITOR.',
        });
        return;
      }
      if (actor.role === 'ADMIN' && !ADMIN_CREATABLE_ROLES.includes(role)) {
        res.status(403).json({
          error: 'ROLE_NOT_ALLOWED',
          message: 'Role non autorise a la creation.',
        });
        return;
      }

      const passwordError = validateStaffPassword(password);
      if (passwordError) {
        res.status(400).json({ error: 'WEAK_PASSWORD', message: passwordError });
        return;
      }

      const username = rawUsername.toLowerCase();
      const existing = db
        .prepare(
          `SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(COALESCE(email, '')) = ?`
        )
        .get(username, username) as { id: number } | undefined;
      if (existing) {
        res.status(409).json({
          error: 'ACCOUNT_EXISTS',
          message: 'Un compte existe deja avec cet identifiant ou cet email.',
        });
        return;
      }

      const passwordHash = hashManagerPin(password);
      const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(username);

      const created = withTransaction(db, () => {
        const inserted = db
          .prepare(
            `INSERT INTO users (username, ${hasEmail ? 'email, ' : ''}password_hash, full_name, role, is_active)
             VALUES (?, ${hasEmail ? '?, ' : ''}?, ?, ?, 1)`
          )
          .run(username, ...(hasEmail ? [isEmail ? username : null] : []), passwordHash, fullName, role);

        const userId = Number(inserted.lastInsertRowid);

        if (hasTable(db, 'user_properties')) {
          let propRows = db
            .prepare(`SELECT property_id FROM user_properties WHERE user_id = ? ORDER BY property_id ASC`)
            .all(actor.userId) as Array<{ property_id: number }>;
          if (propRows.length === 0 && hasTable(db, 'properties')) {
            propRows = db
              .prepare(`SELECT id AS property_id FROM properties WHERE is_active = 1 ORDER BY id ASC`)
              .all() as Array<{ property_id: number }>;
          }
          if (propRows.length === 0) {
            propRows = [{ property_id: 1 }];
          }
          const linkStmt = db.prepare(
            `INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (?, ?, ?)`
          );
          for (const pr of propRows) {
            linkStmt.run(userId, pr.property_id, role);
          }
        }

        insertAuditLog(db, {
          entityType: 'users',
          entityId: userId,
          action: 'STAFF_CREATE',
          userId: actor.userId,
          payload: { username, role, createdByRole: actor.role },
        });
        return userId;
      });

      const row = readStaffRow(db, created);
      if (!row) {
        res.status(500).json({ error: 'STAFF_CREATE_FAILED', message: 'Compte non relu apres creation.' });
        return;
      }
      res.status(201).json({ staff: toStaffMember(row) });
    }
  );

  router.patch(
    '/staff/:id/status',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.actor!;
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        res.status(400).json({ error: 'INVALID_STAFF_ID', message: 'Identifiant de compte invalide.' });
        return;
      }
      const activeRaw = req.body?.isActive ?? req.body?.active;
      if (typeof activeRaw !== 'boolean') {
        res.status(400).json({ error: 'INVALID_STATUS', message: 'Champ isActive booleen requis.' });
        return;
      }

      const target = readStaffRow(db, targetId);
      if (!target) {
        res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Compte introuvable.' });
        return;
      }
      // Anti-escalade : un MANAGER ne desactive pas un ADMIN ni un autre MANAGER.
      if (actor.role === 'MANAGER' && (target.role === 'ADMIN' || target.role === 'MANAGER')) {
        res.status(403).json({
          error: 'ROLE_NOT_ALLOWED_FOR_MANAGER',
          message: 'Un MANAGER ne peut modifier que les comptes operationnels.',
        });
        return;
      }
      if (targetId === actor.userId && activeRaw === false) {
        res.status(409).json({
          error: 'CANNOT_DISABLE_SELF',
          message: 'Impossible de desactiver son propre compte.',
        });
        return;
      }

      withTransaction(db, () => {
        db.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(activeRaw ? 1 : 0, targetId);
        insertAuditLog(db, {
          entityType: 'users',
          entityId: targetId,
          action: activeRaw ? 'STAFF_ENABLE' : 'STAFF_DISABLE',
          userId: actor.userId,
          payload: { username: target.username, role: target.role },
        });
      });

      const row = readStaffRow(db, targetId);
      res.json({ staff: row ? toStaffMember(row) : null });
    }
  );

  router.patch(
    '/staff/:id/password',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.actor!;
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        res.status(400).json({ error: 'INVALID_STAFF_ID', message: 'Identifiant de compte invalide.' });
        return;
      }
      const password = String(req.body?.password ?? '');
      const passwordError = validateStaffPassword(password);
      if (passwordError) {
        res.status(400).json({ error: 'WEAK_PASSWORD', message: passwordError });
        return;
      }

      const target = readStaffRow(db, targetId);
      if (!target) {
        res.status(404).json({ error: 'STAFF_NOT_FOUND', message: 'Compte introuvable.' });
        return;
      }
      if (actor.role === 'MANAGER' && (target.role === 'ADMIN' || target.role === 'MANAGER')) {
        res.status(403).json({
          error: 'ROLE_NOT_ALLOWED_FOR_MANAGER',
          message: 'Un MANAGER ne peut reinitialiser que les comptes operationnels.',
        });
        return;
      }

      const passwordHash = hashManagerPin(password);
      withTransaction(db, () => {
        db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(passwordHash, targetId);
        bumpUserTokenVersion(db, targetId);
        insertAuditLog(db, {
          entityType: 'users',
          entityId: targetId,
          action: 'STAFF_PASSWORD_RESET',
          userId: actor.userId,
          payload: { username: target.username, role: target.role },
        });
      });

      res.json({ ok: true, staffId: targetId });
    }
  );

  return router;
}
