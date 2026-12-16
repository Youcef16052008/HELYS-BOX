import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface ChainedLedgerHashInput {
  readonly chainSeq: number;
  readonly prevHash: string | null;
  readonly businessDate: string;
  readonly folioWindowId: number;
  readonly transactionCodeId: number;
  readonly agentUserId: number;
  readonly counterpartyProfileId: number;
  readonly entryType: 'POSTING' | 'PAYMENT' | 'DEPOSIT' | 'ADJUSTMENT' | 'VOID';
  readonly amountMinor: number;
  readonly quantity?: number;
  readonly reference?: string | null;
  readonly reasonCode?: string | null;
  readonly parentEntryId?: number | null;
}

export interface LedgerChainVerificationResult {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly lastSeq: number;
  readonly lastHash: string | null;
  readonly brokenAtSeq: number | null;
  readonly error: string | null;
}

/**
 * Calcule l'empreinte SHA-256 chaînée déterministe d'une écriture du grand livre REA.
 * Sérialisation JSON canonique (tableau ordonné) empêchant toute collision de séparateur.
 */
export function computeChainedLedgerHash(input: ChainedLedgerHashInput): string {
  if (!Number.isSafeInteger(input.chainSeq) || input.chainSeq < 1) {
    throw new Error('INVALID_CHAIN_SEQ: chainSeq doit etre un entier >= 1.');
  }
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor === 0) {
    throw new Error('INVALID_AMOUNT_MINOR: amountMinor doit etre un entier non nul en centimes.');
  }

  const canonicalPayload = JSON.stringify([
    'HELYS_LEDGER_V2',
    input.chainSeq,
    input.prevHash ?? 'GENESIS',
    input.businessDate,
    input.folioWindowId,
    input.transactionCodeId,
    input.agentUserId,
    input.counterpartyProfileId,
    input.entryType,
    input.amountMinor,
    input.quantity ?? 1,
    input.reference ?? null,
    input.reasonCode ?? null,
    input.parentEntryId ?? null,
  ]);

  return createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

/**
 * Vérifie en lecture seule l'intégrité complète de la chaîne SHA-256 de `ledger_entries`.
 */
export function verifyLedgerHashChain(db: DatabaseSync): LedgerChainVerificationResult {
  const rows = db
    .prepare(
      `SELECT chain_seq, prev_hash, entry_hash, business_date, folio_window_id,
              transaction_code_id, agent_user_id, counterparty_profile_id,
              entry_type, amount_minor, quantity, reference, reason_code, parent_entry_id
       FROM ledger_entries
       WHERE chain_seq IS NOT NULL
       ORDER BY chain_seq ASC`
    )
    .all() as Array<{
    chain_seq: number;
    prev_hash: string | null;
    entry_hash: string | null;
    business_date: string;
    folio_window_id: number;
    transaction_code_id: number;
    agent_user_id: number;
    counterparty_profile_id: number;
    entry_type: ChainedLedgerHashInput['entryType'];
    amount_minor: number;
    quantity: number;
    reference: string | null;
    reason_code: string | null;
    parent_entry_id: number | null;
  }>;

  let expectedSeq = 1;
  let expectedPrevHash: string | null = null;

  for (const row of rows) {
    if (row.chain_seq !== expectedSeq) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        lastSeq: expectedSeq - 1,
        lastHash: expectedPrevHash,
        brokenAtSeq: row.chain_seq,
        error: `Discontinuite de sequence : attendu ${expectedSeq}, recu ${row.chain_seq}.`,
      };
    }

    if ((row.prev_hash ?? null) !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        lastSeq: expectedSeq - 1,
        lastHash: expectedPrevHash,
        brokenAtSeq: row.chain_seq,
        error: `Rupture de chainage prev_hash au rang ${row.chain_seq}.`,
      };
    }

    const recomputed = computeChainedLedgerHash({
      chainSeq: row.chain_seq,
      prevHash: row.prev_hash,
      businessDate: row.business_date,
      folioWindowId: row.folio_window_id,
      transactionCodeId: row.transaction_code_id,
      agentUserId: row.agent_user_id,
      counterpartyProfileId: row.counterparty_profile_id,
      entryType: row.entry_type,
      amountMinor: row.amount_minor,
      quantity: row.quantity,
      reference: row.reference,
      reasonCode: row.reason_code,
      parentEntryId: row.parent_entry_id,
    });

    if (row.entry_hash !== recomputed) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        lastSeq: expectedSeq - 1,
        lastHash: expectedPrevHash,
        brokenAtSeq: row.chain_seq,
        error: `Empreinte SHA-256 invalide au rang ${row.chain_seq}.`,
      };
    }

    expectedPrevHash = row.entry_hash;
    expectedSeq += 1;
  }

  return {
    valid: true,
    checkedCount: rows.length,
    lastSeq: rows.length,
    lastHash: expectedPrevHash,
    brokenAtSeq: null,
    error: null,
  };
}
