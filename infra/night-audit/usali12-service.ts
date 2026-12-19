import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import {
  computeEwwIntensity,
  computeUsali12Bridge,
} from '../../core/fiscal/usali12-engine.ts';
import type { Usali12Schedule, UsaliReclassInputLine } from '../../core/fiscal/usali12-engine.ts';

export function recordEwwReading(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly periodMonth: string;
    readonly utilityType: string;
    readonly quantity: number;
    readonly costMinor: number;
    readonly scopeEmission: 'SCOPE_1' | 'SCOPE_2' | 'NONE';
    readonly co2FactorKgPerUnit?: number;
    readonly actorUserId: number;
  }
) {
  const ins = db
    .prepare(
      `INSERT INTO eww_utility_readings (
         property_id, period_month, utility_type, quantity, cost_minor,
         scope_emission, co2_factor_kg_per_unit, recorded_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.propertyId,
      input.periodMonth,
      input.utilityType,
      input.quantity,
      input.costMinor,
      input.scopeEmission,
      input.co2FactorKgPerUnit ?? 0,
      input.actorUserId,
      nowAlgiersIso()
    );
  return { id: Number(ins.lastInsertRowid) };
}

export function upsertPayrollFte(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly periodMonth: string;
    readonly departmentSchedule: string;
    readonly staffTier: 'MANAGEMENT' | 'NON_MANAGEMENT';
    readonly paidHours: number;
    readonly grossCostMinor: number;
    readonly standardMonthlyHours?: number;
  }
) {
  const stdHours = Math.max(1, input.standardMonthlyHours ?? 173.33);
  const fteCount = Number((input.paidHours / stdHours).toFixed(2));
  db.prepare(
    `INSERT INTO payroll_fte_monthly (
       property_id, period_month, department_schedule, staff_tier, paid_hours, fte_count, gross_cost_minor
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(property_id, period_month, department_schedule, staff_tier)
     DO UPDATE SET paid_hours = excluded.paid_hours, fte_count = excluded.fte_count,
                   gross_cost_minor = excluded.gross_cost_minor`
  ).run(
    input.propertyId,
    input.periodMonth,
    input.departmentSchedule,
    input.staffTier,
    input.paidHours,
    fteCount,
    input.grossCostMinor
  );
  return { fteCount };
}

export function getUsali12Statement(
  db: DatabaseSync,
  propertyId: number,
  fromMonth: string,
  toMonth: string,
  extraReclassLines?: readonly UsaliReclassInputLine[]
) {
  const ewwRows = db
    .prepare(
      `SELECT quantity, cost_minor, scope_emission, co2_factor_kg_per_unit
       FROM eww_utility_readings
       WHERE property_id = ? AND period_month BETWEEN ? AND ?`
    )
    .all(propertyId, fromMonth, toMonth) as Array<{
    quantity: number;
    cost_minor: number;
    scope_emission: 'SCOPE_1' | 'SCOPE_2' | 'NONE';
    co2_factor_kg_per_unit: number;
  }>;

  const fteRows = db
    .prepare(
      `SELECT department_schedule, staff_tier, paid_hours, fte_count, gross_cost_minor
       FROM payroll_fte_monthly
       WHERE property_id = ? AND period_month BETWEEN ? AND ?`
    )
    .all(propertyId, fromMonth, toMonth) as Array<{
    department_schedule: string;
    staff_tier: string;
    paid_hours: number;
    fte_count: number;
    gross_cost_minor: number;
  }>;

  const brandRows = db
    .prepare(
      `SELECT fee_type, SUM(amount_minor) AS total_minor
       FROM brand_operator_fees
       WHERE property_id = ? AND period_month BETWEEN ? AND ?
       GROUP BY fee_type`
    )
    .all(propertyId, fromMonth, toMonth) as Array<{ fee_type: string; total_minor: number }>;

  const mktRows = db
    .prepare(
      `SELECT line_type, SUM(amount_minor) AS total_minor, SUM(direct_bookings_attributed) AS bookings
       FROM digital_marketing_spend
       WHERE property_id = ? AND period_month BETWEEN ? AND ?
       GROUP BY line_type`
    )
    .all(propertyId, fromMonth, toMonth) as Array<{ line_type: string; total_minor: number; bookings: number }>;

  const ledgerRows = db
    .prepare(
      `SELECT tc.code, SUM(le.amount_minor) AS total_minor
       FROM ledger_entries le
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE le.property_id = ?
         AND substr(le.business_date, 1, 7) BETWEEN ? AND ?
         AND tc.category IN ('CHARGE', 'ADJUSTMENT')
       GROUP BY tc.code`
    )
    .all(propertyId, fromMonth, toMonth) as Array<{ code: string; total_minor: number }>;

  const lines: UsaliReclassInputLine[] =
    extraReclassLines && extraReclassLines.length > 0
      ? [...extraReclassLines]
      : ledgerRows.map((r) => {
          const code = r.code.toUpperCase();
          let schedule: Usali12Schedule | null = null;
          if (code === 'ROOM') schedule = 'SCH1_ROOMS';
          else if (code === 'REST' || code === 'BKF') schedule = 'SCH2_FB';
          else if (code === 'LND' || code === 'SPA') schedule = 'SCH3_OTHER_OPERATED';
          return { scfAccount: code, amountMinor: r.total_minor, schedule };
        });

  const bridge = computeUsali12Bridge(lines);
  const occupiedNights = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM reservation_nights rn
         JOIN reservations r ON r.id = rn.reservation_id
         WHERE r.property_id = ? AND substr(rn.stay_date, 1, 7) BETWEEN ? AND ?
           AND rn.status IN ('IN_HOUSE', 'COMPLETED')`
      )
      .get(propertyId, fromMonth, toMonth) as { cnt: number }
  ).cnt;

  const eww = computeEwwIntensity(
    ewwRows.map((r) => ({
      quantity: r.quantity,
      costMinor: r.cost_minor,
      scopeEmission: r.scope_emission,
      co2FactorKgPerUnit: r.co2_factor_kg_per_unit,
    })),
    occupiedNights
  );

  return {
    period: { from: fromMonth, to: toMonth },
    bridge,
    schedules: {
      SCH9_EWW: eww,
      SCH15_PAYROLL_FTE: fteRows,
      SCH16_BRAND_OP: brandRows,
      DIGITAL_MARKETING: mktRows,
    },
  };
}
