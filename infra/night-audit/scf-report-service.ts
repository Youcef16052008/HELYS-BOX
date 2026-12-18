import type { DatabaseSync } from 'node:sqlite';
import { buildScfCsv } from '../../core/fiscal/scf-export.ts';
import { getCurrentBusinessDate, getPropertyFiscalContext, hasColumn } from '../inventory/db-tx.ts';

export function getScfAndG50Report(
  db: DatabaseSync,
  propertyId: number,
  startDate?: string,
  endDate?: string
) {
  const fiscal = getPropertyFiscalContext(db, propertyId);
  const bdate = getCurrentBusinessDate(db, propertyId);
  const fromDate = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : `${bdate.slice(0, 7)}-01`;
  const toDate = endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : bdate;

  const hasProp = hasColumn(db, 'ledger_entries', 'property_id');
  const propFilter = hasProp ? 'AND le.property_id = ?' : '';
  const args = hasProp ? [fromDate, toDate, propertyId] : [fromDate, toDate];

  const rows = db
    .prepare(
      `SELECT tc.category, UPPER(tc.code) AS code, tc.default_tax_bps,
              COALESCE(SUM(le.amount_minor), 0) AS total_minor
       FROM ledger_entries le
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE le.business_date >= ? AND le.business_date <= ? ${propFilter}
       GROUP BY tc.category, UPPER(tc.code), tc.default_tax_bps`
    )
    .all(...args) as Array<{
    category: string;
    code: string;
    default_tax_bps: number;
    total_minor: number;
  }>;

  let ht9Minor = 0;
  let ht19Minor = 0;
  let vat9Minor = 0;
  let vat19Minor = 0;
  let touristTaxMinor = 0;
  let stampDutyMinor = 0;
  let cashPaymentsMinor = 0;
  let bankPaymentsMinor = 0;

  for (const r of rows) {
    if (r.category === 'CHARGE') {
      if (r.default_tax_bps === 900) ht9Minor += r.total_minor;
      else ht19Minor += r.total_minor;
    } else if (r.category === 'TAX') {
      if (r.code === 'TAXE_SEJOUR') touristTaxMinor += r.total_minor;
      else if (r.code === 'TIMBRE') stampDutyMinor += r.total_minor;
      else if (r.code.includes('9')) vat9Minor += r.total_minor;
      else vat19Minor += r.total_minor;
    } else if (r.category === 'PAYMENT' || r.category === 'DEPOSIT') {
      const received = Math.max(0, -r.total_minor);
      if (r.code === 'CASH') cashPaymentsMinor += received;
      else bankPaymentsMinor += received;
    }
  }

  return buildScfCsv({
    hotelName: fiscal.hotelName,
    businessDateStart: fromDate,
    businessDateEnd: toDate,
    ht9Minor: Math.max(0, ht9Minor),
    ht19Minor: Math.max(0, ht19Minor),
    vat9Minor: Math.max(0, vat9Minor),
    vat19Minor: Math.max(0, vat19Minor),
    touristTaxMinor: Math.max(0, touristTaxMinor),
    stampDutyMinor: Math.max(0, stampDutyMinor),
    cashPaymentsMinor,
    bankPaymentsMinor,
  });
}
