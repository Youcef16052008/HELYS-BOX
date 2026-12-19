import type { DatabaseSync } from 'node:sqlite';
import { hasColumn, hasTable } from '../inventory/db-tx.ts';

const REPLAY_GUARDED_METHODS = new Set([
  'BANK_TRANSFER',
  'VIREMENT',
  'TRANSFER',
  'CHEQUE',
  'CHECK',
  'BARIDIMOB',
  'MANUAL_BARIDIMOB',
  'BARIDPAY_QR',
]);

export function normalizePaymentRef(raw?: string | null): string {
  return (raw ?? '').trim().toUpperCase();
}

export function isReplayGuardedPaymentMethod(codeOrMethod?: string | null): boolean {
  if (!codeOrMethod) return false;
  return REPLAY_GUARDED_METHODS.has(codeOrMethod.trim().toUpperCase());
}

/**
 * ID-411 : Bouclier anti-rejeu strict.
 * Interdit de réutiliser deux fois la même référence (`UPPER(TRIM(reference))`)
 * pour un même `property_id` et mode bancaire/CCP/BaridiMob (`BANK_TRANSFER`, `CHEQUE`, `BARIDIMOB`).
 */
export function assertPaymentReferenceNotReplayed(
  db: DatabaseSync,
  params: {
    readonly propertyId: number;
    readonly paymentCodeOrMethod: string;
    readonly reference?: string | null;
  }
): void {
  if (!isReplayGuardedPaymentMethod(params.paymentCodeOrMethod)) return;
  const normRef = normalizePaymentRef(params.reference);
  if (!normRef) return;

  // 1. Vérification sur ledger_entries
  const hasLeProp = hasColumn(db, 'ledger_entries', 'property_id');
  const dupLedger = (
    hasLeProp
      ? db
          .prepare(
            `SELECT le.id
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.property_id = ?
               AND le.entry_type IN ('PAYMENT','DEPOSIT')
               AND UPPER(TRIM(COALESCE(le.reference, ''))) = ?
               AND UPPER(tc.code) IN ('BANK_TRANSFER','CHEQUE','CHECK','VIREMENT','TRANSFER','BARIDIMOB')
             LIMIT 1`
          )
          .get(params.propertyId, normRef)
      : db
          .prepare(
            `SELECT le.id
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.entry_type IN ('PAYMENT','DEPOSIT')
               AND UPPER(TRIM(COALESCE(le.reference, ''))) = ?
               AND UPPER(tc.code) IN ('BANK_TRANSFER','CHEQUE','CHECK','VIREMENT','TRANSFER','BARIDIMOB')
             LIMIT 1`
          )
          .get(normRef)
  ) as { id: number } | undefined;

  if (dupLedger) {
    throw new Error(
      `DUPLICATE_PAYMENT_REFERENCE: la reference de paiement "${normRef}" a deja ete utilisee (ecriture #${dupLedger.id}).`
    );
  }

  // 2. Vérification sur ar_settlements (lettrages B2B)
  if (hasTable(db, 'ar_settlements')) {
    const dupAr = db
      .prepare(
        `SELECT id FROM ar_settlements
         WHERE property_id = ?
           AND UPPER(TRIM(COALESCE(payment_reference, ''))) = ?
           AND payment_method IN ('BANK_TRANSFER','CHEQUE')
         LIMIT 1`
      )
      .get(params.propertyId, normRef) as { id: number } | undefined;
    if (dupAr) {
      throw new Error(
        `DUPLICATE_PAYMENT_REFERENCE: la reference bancaire "${normRef}" a deja ete utilisee (lettrage AR #${dupAr.id}).`
      );
    }
  }
}
