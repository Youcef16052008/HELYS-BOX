import type { DatabaseSync } from 'node:sqlite';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import type {
  CashierSessionStatus,
  CashierSessionView,
  RecentPaymentRow,
  UserRole,
} from '../../core/ledger/types.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { getCurrentBusinessDate, hasColumn, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { insertManagerNotification, loadSecurityPolicyWithHash } from './ledger-helpers.ts';

export { checkOutReservation, getInvoiceWithPdf, issueInvoice, verifyInvoiceChain } from './invoice-checkout-service.ts';
export { listManagerNotifications, upsertSecurityPolicy } from './security-policy-service.ts';

interface RawCashierRow {
  readonly id: number;
  readonly user_id: number;
  readonly business_date: string;
  readonly status: CashierSessionStatus;
  readonly opening_float_minor: number;
  readonly expected_drop_minor: number;
  readonly actual_drop_minor: number | null;
  readonly opened_at: string;
  readonly closed_at: string | null;
}

function formatCashierSessionView(
  row: RawCashierRow,
  role: UserRole,
  blindCashierClosing: boolean
): CashierSessionView {
  const isBlind = blindCashierClosing && role === 'RECEPTION';
  const base: CashierSessionView = {
    id: row.id,
    userId: row.user_id,
    businessDate: row.business_date,
    status: row.status,
    openingFloatMinor: row.opening_float_minor,
    actualDropMinor: row.actual_drop_minor,
    declared_cash_centimes: row.actual_drop_minor,
    blindMode: isBlind,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
  };
  if (isBlind) return base;

  const varianceMinor =
    row.actual_drop_minor !== null ? row.actual_drop_minor - row.expected_drop_minor : null;
  return {
    ...base,
    expectedDropMinor: row.expected_drop_minor,
    expected_cash_centimes: row.expected_drop_minor,
    varianceMinor,
    variance_centimes: varianceMinor,
  };
}

export function openCashierSession(
  db: DatabaseSync,
  params: {
    readonly propertyId?: number;
    readonly userId: number;
    readonly openingFloatMinor: number;
    readonly actorRole: UserRole;
  }
): CashierSessionView {
  if (!Number.isSafeInteger(params.openingFloatMinor) || params.openingFloatMinor < 0) {
    throw new Error('INVALID_OPENING_FLOAT: fond de caisse invalide.');
  }
  const propertyId = params.propertyId ?? 1;

  return withTransaction(db, () => {
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const hasProp = hasColumn(db, 'cashier_sessions', 'property_id');
    const inserted = hasProp
      ? db
          .prepare(
            `INSERT INTO cashier_sessions (property_id, user_id, business_date, status, opening_float_minor, expected_drop_minor)
             VALUES (?, ?, ?, 'OPEN', ?, ?)`
          )
          .run(propertyId, params.userId, businessDate, params.openingFloatMinor, params.openingFloatMinor)
      : db
          .prepare(
            `INSERT INTO cashier_sessions (user_id, business_date, status, opening_float_minor, expected_drop_minor)
             VALUES (?, ?, 'OPEN', ?, ?)`
          )
          .run(params.userId, businessDate, params.openingFloatMinor, params.openingFloatMinor);

    const id = Number(inserted.lastInsertRowid);
    insertAuditLog(db, {
      propertyId,
      entityType: 'cashier_sessions',
      entityId: id,
      action: 'CASHIER_OPEN',
      userId: params.userId,
      payload: { propertyId, businessDate, openingFloatMinor: params.openingFloatMinor },
    });

    const row = db
      .prepare(
        `SELECT id, user_id, business_date, status, opening_float_minor, expected_drop_minor,
                actual_drop_minor, opened_at, closed_at
         FROM cashier_sessions WHERE id = ?`
      )
      .get(id) as unknown as RawCashierRow;

    const { policy } = loadSecurityPolicyWithHash(db, propertyId);
    return formatCashierSessionView(row, params.actorRole, policy.blindCashierClosing);
  });
}

export function getOpenCashierSession(
  db: DatabaseSync,
  params: { readonly propertyId?: number; readonly userId: number; readonly role: UserRole }
): CashierSessionView | null {
  const hasProp = hasColumn(db, 'cashier_sessions', 'property_id');
  const propertyId = params.propertyId ?? 1;

  const row = (
    hasProp && params.propertyId !== undefined
      ? db
          .prepare(
            `SELECT id, user_id, business_date, status, opening_float_minor, expected_drop_minor,
                    actual_drop_minor, opened_at, closed_at
             FROM cashier_sessions WHERE property_id = ? AND user_id = ? AND status = 'OPEN'`
          )
          .get(propertyId, params.userId)
      : db
          .prepare(
            `SELECT id, user_id, business_date, status, opening_float_minor, expected_drop_minor,
                    actual_drop_minor, opened_at, closed_at
             FROM cashier_sessions WHERE user_id = ? AND status = 'OPEN'`
          )
          .get(params.userId)
  ) as RawCashierRow | undefined;

  if (!row) return null;
  const { policy } = loadSecurityPolicyWithHash(db, propertyId);
  return formatCashierSessionView(row, params.role, policy.blindCashierClosing);
}

export function listCashierSessions(
  db: DatabaseSync,
  params: {
    readonly propertyId?: number;
    readonly userId: number;
    readonly role: UserRole;
    readonly limit?: number;
  }
): CashierSessionView[] {
  const propertyId = params.propertyId ?? 1;
  const hasProp = hasColumn(db, 'cashier_sessions', 'property_id');
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);
  const conditions: string[] = [];
  const args: Array<number> = [];

  if (hasProp && params.propertyId !== undefined) {
    conditions.push('property_id = ?');
    args.push(propertyId);
  }
  if (params.role === 'RECEPTION') {
    conditions.push('user_id = ?');
    args.push(params.userId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, user_id, business_date, status, opening_float_minor, expected_drop_minor,
              actual_drop_minor, opened_at, closed_at
       FROM cashier_sessions
       ${where}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...args, limit) as unknown as RawCashierRow[];

  const { policy } = loadSecurityPolicyWithHash(db, propertyId);
  return rows.map((row) => formatCashierSessionView(row, params.role, policy.blindCashierClosing));
}

export function closeCashierSession(
  db: DatabaseSync,
  params: {
    readonly sessionId: number;
    readonly actualDropMinor?: number;
    readonly declaredCashCentimes?: number;
    readonly operatorPin?: string;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
    readonly now?: Date;
  }
): CashierSessionView {
  const declaredMinor = params.actualDropMinor ?? params.declaredCashCentimes;
  if (declaredMinor === undefined || !Number.isSafeInteger(declaredMinor) || declaredMinor < 0) {
    throw new Error('INVALID_ACTUAL_DROP: montant compte invalide.');
  }

  return withTransaction(db, () => {
    const hasProp = hasColumn(db, 'cashier_sessions', 'property_id');
    const session = db
      .prepare(
        `SELECT id, ${hasProp ? 'property_id, ' : ''}user_id, business_date, status, opening_float_minor, expected_drop_minor, opened_at
         FROM cashier_sessions WHERE id = ?`
      )
      .get(params.sessionId) as
      | {
          id: number;
          property_id?: number;
          user_id: number;
          business_date: string;
          status: CashierSessionStatus;
          opening_float_minor: number;
          expected_drop_minor: number;
          opened_at: string;
        }
      | undefined;

    if (!session) throw new Error(`CASHIER_SESSION_NOT_FOUND: session ${params.sessionId} introuvable.`);
    if (session.status !== 'OPEN') {
      throw new Error(`CASHIER_SESSION_ALREADY_CLOSED: session ${params.sessionId} deja fermee.`);
    }
    if (params.actorRole === 'RECEPTION' && session.user_id !== params.actorUserId) {
      throw new Error('FORBIDDEN_CASHIER_OWNER: un receptionniste ne peut fermer que sa propre caisse.');
    }

    let verifiedWithPin = 0;
    if (params.actorRole === 'RECEPTION' && hasColumn(db, 'users', 'desk_pin_hash')) {
      const userPinRow = db
        .prepare(`SELECT desk_pin_hash FROM users WHERE id = ?`)
        .get(params.actorUserId) as { desk_pin_hash: string | null } | undefined;
      if (userPinRow?.desk_pin_hash) {
        if (!verifyManagerPin(params.operatorPin, userPinRow.desk_pin_hash)) {
          throw new Error('OPERATOR_PIN_REQUIRED: PIN operateur invalide ou requis pour cloturer la caisse.');
        }
        verifiedWithPin = 1;
      }
    }

    const propertyId = session.property_id ?? 1;
    const closedAt = nowAlgiersIso(params.now);
    const varianceMinor = declaredMinor - session.expected_drop_minor;

    if (hasColumn(db, 'cashier_sessions', 'declared_cash_minor')) {
      db.prepare(
        `UPDATE cashier_sessions
         SET status = 'CLOSED', actual_drop_minor = ?, declared_cash_minor = ?, closed_with_pin = ?, closed_at = ?
         WHERE id = ?`
      ).run(declaredMinor, declaredMinor, verifiedWithPin, closedAt, session.id);
    } else {
      db.prepare(
        `UPDATE cashier_sessions
         SET status = 'CLOSED', actual_drop_minor = ?, closed_at = ?
         WHERE id = ?`
      ).run(declaredMinor, closedAt, session.id);
    }

    if (Math.abs(varianceMinor) >= 100) {
      insertManagerNotification(db, {
        propertyId,
        eventType: 'CASH_VARIANCE',
        severity: Math.abs(varianceMinor) >= 100_000 ? 'CRITICAL' : 'WARNING',
        actorUserId: params.actorUserId,
        entityType: 'cashier_sessions',
        entityId: session.id,
        message: `Ecart de caisse session #${session.id} (${session.business_date}): ecart de ${varianceMinor} centimes.`,
      });
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'cashier_sessions',
      entityId: session.id,
      action: 'CASHIER_CLOSE',
      userId: params.actorUserId,
      payload: {
        expectedDropMinor: session.expected_drop_minor,
        actualDropMinor: declaredMinor,
        varianceMinor,
        closedWithPin: verifiedWithPin === 1,
      },
    });

    const { policy } = loadSecurityPolicyWithHash(db, propertyId);
    return formatCashierSessionView(
      {
        id: session.id,
        user_id: session.user_id,
        business_date: session.business_date,
        status: 'CLOSED',
        opening_float_minor: session.opening_float_minor,
        expected_drop_minor: session.expected_drop_minor,
        actual_drop_minor: declaredMinor,
        opened_at: session.opened_at,
        closed_at: closedAt,
      },
      params.actorRole,
      policy.blindCashierClosing
    );
  });
}

export function getReceptionRecentPayments(
  db: DatabaseSync,
  propertyId?: number,
  options?: { readonly actorUserId?: number; readonly actorRole?: UserRole }
): RecentPaymentRow[] {
  const mapRows = (
    rows: Array<{
      id: number;
      business_date: string;
      cashier_session_id: number | null;
      entry_type: 'PAYMENT' | 'DEPOSIT';
      amount_minor: number;
      reference: string | null;
      created_at: string;
      payment_label: string;
    }>
  ): RecentPaymentRow[] =>
    rows.map((r) => ({
      id: r.id,
      businessDate: r.business_date,
      cashierSessionId: r.cashier_session_id,
      entryType: r.entry_type,
      amountMinor: r.amount_minor,
      reference: r.reference,
      paymentLabel: r.payment_label,
      createdAt: r.created_at,
    }));

  if (options?.actorRole === 'RECEPTION' && options.actorUserId !== undefined) {
    const resolvedPropId = propertyId ?? 1;
    const { policy } = loadSecurityPolicyWithHash(db, resolvedPropId);
    const open = getOpenCashierSession(db, { propertyId, userId: options.actorUserId, role: 'RECEPTION' });
    if (!open) return [];
    const rows = db
      .prepare(
        `SELECT le.id, le.business_date, le.cashier_session_id, le.entry_type,
                le.amount_minor, le.reference, le.created_at, tc.label AS payment_label
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.cashier_session_id = ? AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
         ORDER BY le.id DESC LIMIT 3`
      )
      .all(open.id) as Parameters<typeof mapRows>[0];
    if (policy.blindCashierClosing) {
      return rows.map((r) => ({
        id: r.id,
        businessDate: r.business_date,
        cashierSessionId: r.cashier_session_id,
        entryType: r.entry_type,
        reference: r.reference,
        paymentLabel: r.payment_label,
        createdAt: r.created_at,
      })) as unknown as RecentPaymentRow[];
    }
    return mapRows(rows);
  }

  const useProp = propertyId !== undefined && hasColumn(db, 'ledger_entries', 'property_id');
  const rows = (
    useProp
      ? db
          .prepare(
            `SELECT le.id, le.business_date, le.cashier_session_id, le.entry_type,
                    le.amount_minor, le.reference, le.created_at, tc.label AS payment_label
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.property_id = ? AND le.entry_type IN ('PAYMENT', 'DEPOSIT') AND le.business_date = ?
             ORDER BY le.id DESC LIMIT 3`
          )
          .all(propertyId!, getCurrentBusinessDate(db, propertyId!))
      : db
          .prepare(
            `SELECT id, business_date, cashier_session_id, entry_type, amount_minor, reference, created_at, payment_label
             FROM v_reception_recent_payments`
          )
          .all()
  ) as Parameters<typeof mapRows>[0];

  return mapRows(rows);
}
