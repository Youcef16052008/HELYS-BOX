import type { DatabaseSync } from 'node:sqlite';
import {
  assertPaymentReferenceIfRequired,
  computeStampDutyMinor,
  DEFAULT_DZ_STAMP_DUTY_BRACKETS,
} from '../../core/fiscal/dz-fiscal.ts';
import { extractFiscalActiveFlags } from '../../core/fiscal/feature-flags.ts';
import { addDaysYmd } from '../../core/inventory/availability-and-pricing.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { loadPropertyFeatureFlags } from '../fiscal/property-flags-service.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  hasTable,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { assertPaymentReferenceNotReplayed } from './payment-replay-shield.ts';

export type ArPaymentMethod = 'BANK_TRANSFER' | 'CHEQUE' | 'CARD' | 'CASH';
export type ArStatus = 'UNPAID' | 'PARTIAL' | 'PAID';

const VALID_METHODS = new Set<ArPaymentMethod>(['BANK_TRANSFER', 'CHEQUE', 'CARD', 'CASH']);

function diffDaysIso(fromIso: string, toIso: string): number {
  const f = Date.parse(`${fromIso}T00:00:00Z`);
  const t = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return 0;
  return Math.floor((t - f) / 86_400_000);
}

interface RawArInvoiceRow {
  invoice_id: number;
  invoice_no: string;
  business_date: string;
  due_date: string | null;
  total_minor: number;
  company_profile_id: number;
  company_name: string;
  company_tax_id: string | null;
  payment_terms_days: number;
  credit_limit_minor: number | null;
  paid_minor: number;
}

function loadDirectBillInvoices(
  db: DatabaseSync,
  propertyId: number,
  companyProfileId?: number
): RawArInvoiceRow[] {
  const hasDue = hasColumn(db, 'invoices', 'due_date');
  const hasTerms = hasColumn(db, 'profiles', 'payment_terms_days');
  const hasCredit = hasColumn(db, 'profiles', 'credit_limit_minor');
  const hasSettlements = hasTable(db, 'ar_settlements');

  const args: Array<number> = [propertyId];
  let extraWhere = '';
  if (companyProfileId !== undefined) {
    extraWhere = 'AND p.id = ?';
    args.push(companyProfileId);
  }

  return db
    .prepare(
      `SELECT i.id AS invoice_id,
              i.invoice_no,
              i.business_date,
              ${hasDue ? 'i.due_date' : 'NULL'} AS due_date,
              i.total_minor,
              p.id AS company_profile_id,
              TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS company_name,
              p.tax_id AS company_tax_id,
              ${hasTerms ? 'COALESCE(p.payment_terms_days, 30)' : '30'} AS payment_terms_days,
              ${hasCredit ? 'p.credit_limit_minor' : 'NULL'} AS credit_limit_minor,
              ${
                hasSettlements
                  ? 'COALESCE((SELECT SUM(s.amount_minor) FROM ar_settlements s WHERE s.invoice_id = i.id), 0)'
                  : '0'
              } AS paid_minor
       FROM invoices i
       JOIN folio_windows fw ON fw.id = i.folio_window_id
       JOIN profiles p ON p.id = fw.payer_profile_id
       WHERE i.property_id = ?
         AND COALESCE(i.doc_type, 'INV') = 'INV'
         AND p.profile_type = 'COMPANY'
         ${extraWhere}
       ORDER BY i.business_date ASC, i.id ASC`
    )
    .all(...args) as unknown as RawArInvoiceRow[];
}

export interface ArAgingCompanyBucket {
  readonly companyProfileId: number;
  readonly companyName: string;
  readonly creditLimitMinor: number | null;
  readonly bucket0to30Minor: number;
  readonly bucket31to60Minor: number;
  readonly bucket61to90Minor: number;
  readonly bucketOver90Minor: number;
  readonly totalOutstandingMinor: number;
  readonly openInvoicesCount: number;
}

export function getArAgingReport(
  db: DatabaseSync,
  propertyId: number,
  asOfDate?: string
) {
  const refDate = asOfDate?.trim() || getCurrentBusinessDate(db, propertyId);
  const rows = loadDirectBillInvoices(db, propertyId);

  const byCompany = new Map<
    number,
    {
      companyProfileId: number;
      companyName: string;
      creditLimitMinor: number | null;
      bucket0to30Minor: number;
      bucket31to60Minor: number;
      bucket61to90Minor: number;
      bucketOver90Minor: number;
      totalOutstandingMinor: number;
      openInvoicesCount: number;
    }
  >();

  for (const r of rows) {
    const remaining = Math.max(0, Number(r.total_minor) - Number(r.paid_minor));
    if (remaining <= 0) continue;
    const dueDate = r.due_date || addDaysYmd(r.business_date, Number(r.payment_terms_days || 30));
    const ageDays = Math.max(0, diffDaysIso(dueDate, refDate));

    let bucket = byCompany.get(r.company_profile_id);
    if (!bucket) {
      bucket = {
        companyProfileId: r.company_profile_id,
        companyName: r.company_name,
        creditLimitMinor: r.credit_limit_minor,
        bucket0to30Minor: 0,
        bucket31to60Minor: 0,
        bucket61to90Minor: 0,
        bucketOver90Minor: 0,
        totalOutstandingMinor: 0,
        openInvoicesCount: 0,
      };
      byCompany.set(r.company_profile_id, bucket);
    }

    if (ageDays <= 30) bucket.bucket0to30Minor += remaining;
    else if (ageDays <= 60) bucket.bucket31to60Minor += remaining;
    else if (ageDays <= 90) bucket.bucket61to90Minor += remaining;
    else bucket.bucketOver90Minor += remaining;

    bucket.totalOutstandingMinor += remaining;
    bucket.openInvoicesCount += 1;
  }

  const companies: ArAgingCompanyBucket[] = [...byCompany.values()].sort(
    (a, b) => b.totalOutstandingMinor - a.totalOutstandingMinor
  );

  return {
    propertyId,
    asOfDate: refDate,
    companies,
    totals: {
      bucket0to30Minor: companies.reduce((a, c) => a + c.bucket0to30Minor, 0),
      bucket31to60Minor: companies.reduce((a, c) => a + c.bucket31to60Minor, 0),
      bucket61to90Minor: companies.reduce((a, c) => a + c.bucket61to90Minor, 0),
      bucketOver90Minor: companies.reduce((a, c) => a + c.bucketOver90Minor, 0),
      totalOutstandingMinor: companies.reduce((a, c) => a + c.totalOutstandingMinor, 0),
    },
  };
}

export function getCompanyArStatement(
  db: DatabaseSync,
  propertyId: number,
  companyProfileId: number,
  asOfDate?: string
) {
  const refDate = asOfDate?.trim() || getCurrentBusinessDate(db, propertyId);
  const hasProfProp = hasColumn(db, 'profiles', 'property_id');
  const comp = (
    hasProfProp
      ? db
          .prepare(
            `SELECT id, last_name, tax_id,
                    ${hasColumn(db, 'profiles', 'payment_terms_days') ? 'COALESCE(payment_terms_days, 30)' : '30'} AS payment_terms_days
             FROM profiles WHERE id = ? AND property_id = ?`
          )
          .get(companyProfileId, propertyId)
      : db
          .prepare(
            `SELECT id, last_name, tax_id,
                    ${hasColumn(db, 'profiles', 'payment_terms_days') ? 'COALESCE(payment_terms_days, 30)' : '30'} AS payment_terms_days
             FROM profiles WHERE id = ?`
          )
          .get(companyProfileId)
  ) as
    | { id: number; last_name: string; tax_id: string | null; payment_terms_days: number }
    | undefined;
  if (!comp) throw new Error(`PROFILE_NOT_FOUND: societe #${companyProfileId} introuvable.`);

  const rows = loadDirectBillInvoices(db, propertyId, companyProfileId);
  const lines = rows.map((r) => {
    const dueDate = r.due_date || addDaysYmd(r.business_date, Number(r.payment_terms_days || 30));
    const paidMinor = Number(r.paid_minor);
    const remainingMinor = Math.max(0, Number(r.total_minor) - paidMinor);
    const arStatus: ArStatus = remainingMinor === 0 ? 'PAID' : paidMinor > 0 ? 'PARTIAL' : 'UNPAID';
    const daysOverdue = remainingMinor > 0 ? Math.max(0, diffDaysIso(dueDate, refDate)) : 0;
    return {
      invoiceId: r.invoice_id,
      invoiceNo: r.invoice_no,
      businessDate: r.business_date,
      dueDate,
      totalMinor: Number(r.total_minor),
      paidMinor,
      remainingMinor,
      arStatus,
      daysOverdue,
    };
  });

  return {
    companyProfileId: comp.id,
    companyName: comp.last_name,
    companyTaxId: comp.tax_id ?? '',
    paymentTermsDays: Number(comp.payment_terms_days),
    asOfDate: refDate,
    lines,
    totalOutstandingMinor: lines.reduce((a, l) => a + l.remainingMinor, 0),
  };
}

export function recordArSettlement(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly invoiceId: number;
    readonly amountMinor: number;
    readonly paymentMethod: ArPaymentMethod;
    readonly paymentReference?: string | null;
    readonly receivedAt?: string;
    readonly actorUserId: number;
    readonly now?: Date;
  }
) {
  if (!hasTable(db, 'ar_settlements')) {
    throw new Error('MIGRATION_REQUIRED: table ar_settlements absente.');
  }
  const amount = Number(input.amountMinor);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('INVALID_AMOUNT: montant de lettrage invalide (centimes > 0 requis).');
  }
  const method = String(input.paymentMethod ?? '').toUpperCase() as ArPaymentMethod;
  if (!VALID_METHODS.has(method)) {
    throw new Error(`INVALID_PAYMENT_METHOD: mode invalide (${input.paymentMethod}).`);
  }

  // Règle R4 (amende 2 000 DA) : référence obligatoire sur virement / chèque
  assertPaymentReferenceIfRequired(method, input.paymentReference);

  return withTransaction(db, () => {
    // Bouclier anti-rejeu (ID-411)
    assertPaymentReferenceNotReplayed(db, {
      propertyId: input.propertyId,
      paymentCodeOrMethod: method,
      reference: input.paymentReference,
    });

    const inv = db
      .prepare(
        `SELECT i.id, i.property_id, i.total_minor, fw.payer_profile_id AS company_profile_id,
                COALESCE((SELECT SUM(s.amount_minor) FROM ar_settlements s WHERE s.invoice_id = i.id), 0) AS paid_minor
         FROM invoices i
         JOIN folio_windows fw ON fw.id = i.folio_window_id
         WHERE i.id = ? AND i.property_id = ?`
      )
      .get(input.invoiceId, input.propertyId) as
      | {
          id: number;
          property_id: number;
          total_minor: number;
          company_profile_id: number;
          paid_minor: number;
        }
      | undefined;
    if (!inv) {
      throw new Error(`INVOICE_NOT_FOUND: facture #${input.invoiceId} introuvable.`);
    }

    const remainingBefore = Number(inv.total_minor) - Number(inv.paid_minor);
    if (amount > remainingBefore) {
      throw new Error(
        `OVERPAYMENT_REJECTED: montant (${amount}) superieur au solde restant (${remainingBefore}).`
      );
    }

    const createdAt = nowAlgiersIso(input.now);
    const businessDate = getCurrentBusinessDate(db, input.propertyId);
    const receivedAt = input.receivedAt?.trim() || businessDate;
    const ref = input.paymentReference?.trim() || null;

    let stampDutyMinor = 0;
    let cashierSessionId: number | null = null;

    if (method === 'CASH') {
      const hasCsProp = hasColumn(db, 'cashier_sessions', 'property_id');
      const openCs = (
        hasCsProp
          ? db
              .prepare(
                `SELECT id FROM cashier_sessions WHERE property_id = ? AND user_id = ? AND status = 'OPEN'`
              )
              .get(input.propertyId, input.actorUserId)
          : db
              .prepare(`SELECT id FROM cashier_sessions WHERE user_id = ? AND status = 'OPEN'`)
              .get(input.actorUserId)
      ) as { id: number } | undefined;
      if (!openCs) {
        throw new Error(
          'CASHIER_SESSION_REQUIRED: une session de caisse ouverte est obligatoire pour encaisser un reglement AR en especes.'
        );
      }
      cashierSessionId = openCs.id;
      const flags = loadPropertyFeatureFlags(db, input.propertyId);
      const activeFlags = extractFiscalActiveFlags(flags, businessDate);
      stampDutyMinor = computeStampDutyMinor(amount, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH', activeFlags);
    }

    const hasStampCol = hasColumn(db, 'ar_settlements', 'stamp_duty_minor');
    const ins = hasStampCol
      ? db
          .prepare(
            `INSERT INTO ar_settlements (
               property_id, company_profile_id, invoice_id, amount_minor,
               payment_method, payment_reference, received_at, recorded_by, created_at,
               stamp_duty_minor, cashier_session_id
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.propertyId,
            inv.company_profile_id,
            inv.id,
            amount,
            method,
            ref,
            receivedAt,
            input.actorUserId,
            createdAt,
            stampDutyMinor,
            cashierSessionId
          )
      : db
          .prepare(
            `INSERT INTO ar_settlements (
               property_id, company_profile_id, invoice_id, amount_minor,
               payment_method, payment_reference, received_at, recorded_by, created_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.propertyId,
            inv.company_profile_id,
            inv.id,
            amount,
            method,
            ref,
            receivedAt,
            input.actorUserId,
            createdAt
          );

    if (method === 'CASH' && cashierSessionId !== null) {
      db.prepare(
        `UPDATE cashier_sessions SET expected_drop_minor = expected_drop_minor + ? WHERE id = ?`
      ).run(amount + stampDutyMinor, cashierSessionId);
    }

    const paidAfter = Number(inv.paid_minor) + amount;
    const remainingAfter = Math.max(0, Number(inv.total_minor) - paidAfter);
    const arStatus: ArStatus = remainingAfter === 0 ? 'PAID' : 'PARTIAL';

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'ar_settlements',
      entityId: Number(ins.lastInsertRowid),
      action: 'AR_SETTLEMENT_RECORDED',
      userId: input.actorUserId,
      payload: {
        invoiceId: inv.id,
        companyProfileId: inv.company_profile_id,
        amountMinor: amount,
        paymentMethod: method,
        paymentReference: ref,
        arStatus,
      },
    });

    return {
      settlementId: Number(ins.lastInsertRowid),
      invoiceId: inv.id,
      amountMinor: amount,
      stampDutyMinor,
      cashierSessionId,
      paidMinor: paidAfter,
      remainingMinor: remainingAfter,
      arStatus,
    };
  });
}
