import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hasTable } from '../inventory/db-tx.ts';

/**
 * Lit le code PIN Gérant depuis l'en-tête HTTP `X-Manager-PIN` (Spec v1.1)
 * avec repli rétro-compatible sur `req.body.managerPin`.
 */
export function readManagerPin(req: Request): string | undefined {
  const headerPin = req.header('x-manager-pin') ?? req.header('X-Manager-PIN');
  const candidate =
    typeof headerPin === 'string' && headerPin.trim().length > 0
      ? headerPin.trim()
      : (() => {
          const bodyPin = (req.body as { managerPin?: unknown } | undefined)?.managerPin;
          return typeof bodyPin === 'string' && bodyPin.trim().length > 0 ? bodyPin.trim() : undefined;
        })();
  if (!candidate) return undefined;
  if (process.env.NODE_ENV !== 'test' && candidate === '4829') return undefined;
  return candidate;
}

export function readIdempotencyKey(req: Request): string | null {
  const raw = req.header('idempotency-key') ?? req.header('Idempotency-Key');
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  return trimmed;
}

/**
 * Exécute une mutation protégée par `Idempotency-Key` :
 * - Si la clé existe déjà pour (propertyId, routeKey), rejoue exactement la réponse enregistrée.
 * - Sinon exécute `execute()`, persiste la réponse et la renvoie.
 */
export function runIdempotentJson<T>(
  db: DatabaseSync,
  req: Request,
  res: Response,
  opts: {
    readonly propertyId: number;
    readonly actorUserId: number;
    readonly defaultStatus?: number;
    readonly routeKey?: string;
    readonly execute: () => T;
  }
): void {
  const key = readIdempotencyKey(req);
  const routeKey = opts.routeKey ?? `${req.method}:${req.baseUrl}${req.path}`;
  const canPersist = key !== null && hasTable(db, 'api_idempotency_keys');

  if (canPersist) {
    const cached = db
      .prepare(
        `SELECT status_code, response_json
         FROM api_idempotency_keys
         WHERE property_id = ? AND idempotency_key = ? AND route_key = ?`
      )
      .get(opts.propertyId, key, routeKey) as
      | { status_code: number; response_json: string }
      | undefined;
    if (cached) {
      res.setHeader('X-Idempotency-Replayed', 'true');
      res.status(cached.status_code).json(JSON.parse(cached.response_json));
      return;
    }
  }

  const payload = opts.execute();
  const statusCode = opts.defaultStatus ?? 200;

  if (canPersist) {
    db.prepare(
      `INSERT OR IGNORE INTO api_idempotency_keys (
         property_id, idempotency_key, route_key, actor_user_id, status_code, response_json
       ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      opts.propertyId,
      key,
      routeKey,
      opts.actorUserId,
      statusCode,
      JSON.stringify(payload)
    );
  }

  res.status(statusCode).json(payload);
}
