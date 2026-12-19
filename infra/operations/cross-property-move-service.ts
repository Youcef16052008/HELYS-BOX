import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/operations/types.ts';
import {
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { appendChainedLedgerEntry } from '../ledger/ledger-helpers.ts';
import { ensureFolioAndWindow1 } from '../night-audit/night-audit-postings.ts';
import { getCurrentBusinessDate } from '../inventory/db-tx.ts';

export interface CrossPropertyMoveInput {
  readonly sourceReservationId: number;
  readonly targetPropertyId: number;
  readonly targetRoomTypeId: number;
  readonly targetRatePlanId: number;
  readonly reason: string;
  readonly actorUserId: number;
  readonly actorRole: UserRole;
  readonly now?: Date;
}

export interface CrossPropertyMoveResult {
  readonly transferId: number;
  readonly sourcePropertyId: number;
  readonly targetPropertyId: number;
  readonly sourceReservationId: number;
  readonly targetReservationId: number;
  readonly targetConfirmationNo: string;
  readonly transferredDepositMinor: number;
}

/**
 * Transfert inter-sites (`ID-026`) : déloge une réservation et son dépôt
 * non consommé vers un second établissement du même groupe (Holding).
 *
 * Aucune écriture comptable n'est effacée sur le site d'origine :
 * une écriture de compensation `INTERCOMPANY_TRANSFER` est ajoutée en
 * append-only sur la source et un dépôt miroir est inscrit sur la cible.
 */
export function executeCrossPropertyMove(
  db: DatabaseSync,
  input: CrossPropertyMoveInput
): CrossPropertyMoveResult {
  if (input.actorRole !== 'ADMIN' && input.actorRole !== 'MANAGER') {
    throw new Error('FORBIDDEN: transfert inter-sites reserve aux roles ADMIN / MANAGER.');
  }
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new Error('INVALID_REASON: motif obligatoire pour un transfert inter-sites.');
  }

  return withTransaction(db, () => {
    const src = db
      .prepare(
        `SELECT id, property_id, guest_profile_id, company_profile_id,
                arrival_date, departure_date, adults, children, status, payment_method
         FROM reservations WHERE id = ?`
      )
      .get(input.sourceReservationId) as
      | {
          id: number;
          property_id: number;
          guest_profile_id: number;
          company_profile_id: number | null;
          arrival_date: string;
          departure_date: string;
          adults: number;
          children: number;
          status: string;
          payment_method: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL';
        }
      | undefined;

    if (!src) {
      throw new Error(`RESERVATION_NOT_FOUND: reservation #${input.sourceReservationId} introuvable.`);
    }
    if (src.property_id === input.targetPropertyId) {
      throw new Error('INVALID_TARGET: le site cible doit differer du site d origine.');
    }

    const srcProp = db
      .prepare(`SELECT id, organization_id FROM properties WHERE id = ?`)
      .get(src.property_id) as { id: number; organization_id: number } | undefined;
    const dstProp = db
      .prepare(`SELECT id, organization_id FROM properties WHERE id = ?`)
      .get(input.targetPropertyId) as { id: number; organization_id: number } | undefined;

    if (!srcProp || !dstProp) {
      throw new Error('PROPERTY_NOT_FOUND: site source ou cible introuvable.');
    }
    if (srcProp.organization_id !== dstProp.organization_id) {
      throw new Error('FORBIDDEN: transfert inter-sites limite au meme Holding (organization_id).');
    }

    // Calcul du dépôt net non consommé sur le site source (paiements/dépôts = montants négatifs)
    const depRow = db
      .prepare(
        `SELECT COALESCE(SUM(-le.amount_minor), 0) AS net_deposit
         FROM ledger_entries le
         JOIN folio_windows fw ON fw.id = le.folio_window_id
         JOIN folios f ON f.id = fw.folio_id
         WHERE f.reservation_id = ? AND le.entry_type IN ('DEPOSIT', 'PAYMENT')`
      )
      .get(src.id) as { net_deposit: number };
    const transferredDepositMinor = Math.max(0, depRow.net_deposit);

    // Créer la réservation miroir sur le site cible
    const dstRes = createReservation(db, {
      propertyId: input.targetPropertyId,
      guestProfileId: src.guest_profile_id,
      companyProfileId: src.company_profile_id ?? undefined,
      roomTypeId: input.targetRoomTypeId,
      ratePlanId: input.targetRatePlanId,
      arrivalDate: src.arrival_date,
      departureDate: src.departure_date,
      adults: src.adults,
      children: src.children,
      paymentMethod: src.payment_method,
      sourceChannel: 'DIRECT',
      createdByUserId: input.actorUserId,
    });

    const transferRef = `INTERCO-${src.property_id}TO${input.targetPropertyId}-${src.id}`;

    if (transferredDepositMinor > 0) {
      const transferTx = db
        .prepare(
          `SELECT id FROM transaction_codes
           WHERE UPPER(code) IN ('BANK_TRANSFER', 'ADJ')
           ORDER BY CASE WHEN UPPER(code) = 'BANK_TRANSFER' THEN 0 ELSE 1 END
           LIMIT 1`
        )
        .get() as { id: number } | undefined;
      if (!transferTx) {
        throw new Error('TX_CODE_MISSING: aucun code transaction inter-compagnies disponible.');
      }

      const srcFolio = ensureFolioAndWindow1(db, src.id, src.guest_profile_id, src.property_id);
      const dstFolio = ensureFolioAndWindow1(db, dstRes.id, src.guest_profile_id, input.targetPropertyId);

      const lastDepEntry = db
        .prepare(
          `SELECT le.id
           FROM ledger_entries le
           JOIN folio_windows fw ON fw.id = le.folio_window_id
           JOIN folios f ON f.id = fw.folio_id
           WHERE f.reservation_id = ? AND le.entry_type IN ('DEPOSIT', 'PAYMENT')
           ORDER BY le.id DESC LIMIT 1`
        )
        .get(src.id) as { id: number } | undefined;

      // Source : écriture compensatoire positive (zéro suppression d'historique)
      appendChainedLedgerEntry(db, {
        propertyId: src.property_id,
        businessDate: getCurrentBusinessDate(db, src.property_id),
        folioWindowId: srcFolio.window1Id,
        transactionCodeId: transferTx.id,
        agentUserId: input.actorUserId,
        counterpartyProfileId: src.guest_profile_id,
        entryType: 'ADJUSTMENT',
        amountMinor: transferredDepositMinor,
        parentEntryId: lastDepEntry?.id ?? null,
        reasonCode: 'INTERCOMPANY_TRANSFER',
        reference: `INTERCOMPANY_TRANSFER:${transferRef}`,
        supplement: reason,
      });

      // Cible : dépôt miroir négatif (crédit client)
      appendChainedLedgerEntry(db, {
        propertyId: input.targetPropertyId,
        businessDate: getCurrentBusinessDate(db, input.targetPropertyId),
        folioWindowId: dstFolio.window1Id,
        transactionCodeId: transferTx.id,
        agentUserId: input.actorUserId,
        counterpartyProfileId: src.guest_profile_id,
        entryType: 'DEPOSIT',
        amountMinor: -transferredDepositMinor,
        reference: `INTERCOMPANY_TRANSFER:${transferRef}`,
        supplement: reason,
      });
    }

    // Clôturer la réservation source en CANCELLED (sans toucher aux écritures passées)
    db.prepare(
      `UPDATE reservations SET status = 'CANCELLED', room_id = NULL, cancel_reason = ? WHERE id = ?`
    ).run(`INTERCOMPANY_TRANSFER: ${reason}`, src.id);
    db.prepare(`UPDATE reservation_nights SET status = 'CANCELLED' WHERE reservation_id = ?`).run(src.id);

    const createdAt = nowAlgiersIso(input.now);
    const ins = db
      .prepare(
        `INSERT INTO intercompany_transfers (
           organization_id, source_property_id, target_property_id,
           source_reservation_id, target_reservation_id, transferred_deposit_minor,
           reason, actor_user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        srcProp.organization_id,
        src.property_id,
        input.targetPropertyId,
        src.id,
        dstRes.id,
        transferredDepositMinor,
        reason,
        input.actorUserId,
        createdAt
      );
    const transferId = Number(ins.lastInsertRowid);

    insertAuditLog(db, {
      propertyId: src.property_id,
      entityType: 'reservations',
      entityId: src.id,
      action: 'INTERCOMPANY_TRANSFER_OUT',
      userId: input.actorUserId,
      payload: { transferId, targetPropertyId: input.targetPropertyId, targetReservationId: dstRes.id, transferredDepositMinor },
    });
    insertAuditLog(db, {
      propertyId: input.targetPropertyId,
      entityType: 'reservations',
      entityId: dstRes.id,
      action: 'INTERCOMPANY_TRANSFER_IN',
      userId: input.actorUserId,
      payload: { transferId, sourcePropertyId: src.property_id, sourceReservationId: src.id, transferredDepositMinor },
    });

    return {
      transferId,
      sourcePropertyId: src.property_id,
      targetPropertyId: input.targetPropertyId,
      sourceReservationId: src.id,
      targetReservationId: dstRes.id,
      targetConfirmationNo: dstRes.confirmationNo,
      transferredDepositMinor,
    };
  });
}
