import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasColumn, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';

export type Foreign24hAlertLevel = 'NOT_APPLICABLE' | 'DECLARED' | 'OK' | 'WARNING_6H' | 'OVERDUE_24H';

export function computeForeign24hAlert(params: {
  readonly status: string;
  readonly nationality: string | null | undefined;
  readonly checkedInAt: string | null | undefined;
  readonly policeDeclaredAt: string | null | undefined;
  readonly now?: Date;
}): Foreign24hAlertLevel {
  if (params.status !== 'CHECKED_IN') return 'NOT_APPLICABLE';
  const nat = (params.nationality ?? '').trim().toUpperCase();
  if (!nat || nat === 'DZ' || nat === 'DZA' || nat === 'ALGERIENNE' || nat === 'ALGÉRIENNE') {
    return 'NOT_APPLICABLE';
  }
  if (params.policeDeclaredAt) return 'DECLARED';
  if (!params.checkedInAt) return 'OK';

  const checkedMs = Date.parse(params.checkedInAt);
  if (!Number.isFinite(checkedMs)) return 'OK';
  const nowMs = (params.now ?? new Date()).getTime();
  const elapsedHours = (nowMs - checkedMs) / (1000 * 60 * 60);
  if (elapsedHours > 24) return 'OVERDUE_24H';
  if (elapsedHours >= 18) return 'WARNING_6H';
  return 'OK';
}

export function markPoliceDeclarationDeposited(
  db: DatabaseSync,
  input: { readonly reservationId: number; readonly propertyId: number; readonly actorUserId: number; readonly now?: Date }
): { readonly reservationId: number; readonly policeDeclaredAt: string } {
  return withTransaction(db, () => {
    const hasProp = hasColumn(db, 'reservations', 'property_id');
    const row = db
      .prepare(`SELECT id${hasProp ? ', property_id' : ''} FROM reservations WHERE id = ?`)
      .get(input.reservationId) as { id: number; property_id?: number } | undefined;
    if (!row) throw new Error(`RESERVATION_NOT_FOUND: reservation #${input.reservationId} introuvable.`);
    if (hasProp && (row.property_id ?? 1) !== input.propertyId) {
      throw new Error('FORBIDDEN_PROPERTY_ACCESS: reservation hors etablissement actif.');
    }

    const declaredAt = nowAlgiersIso(input.now);
    if (hasColumn(db, 'reservations', 'police_declared_at')) {
      db.prepare(
        `UPDATE reservations SET police_declared_at = ?, police_declared_by = ? WHERE id = ?`
      ).run(declaredAt, input.actorUserId, input.reservationId);
    }

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'reservations',
      entityId: input.reservationId,
      action: 'POLICE_24H_DECLARED',
      userId: input.actorUserId,
      payload: { policeDeclaredAt: declaredAt },
    });

    return { reservationId: input.reservationId, policeDeclaredAt: declaredAt };
  });
}
