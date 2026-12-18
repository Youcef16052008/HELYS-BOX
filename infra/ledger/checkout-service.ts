import type { DatabaseSync } from 'node:sqlite';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import type { UserRole } from '../../core/ledger/types.ts';
import { assertReservationTransition, nowAlgiersIso, syncRoomStateForEvent } from '../../core/operations/fsm.ts';
import type { ReservationStatus } from '../../core/operations/types.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  insertAuditLog,
  resolveReservationPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import { getFolioSummary, reversePostedNights } from './folio-service.ts';
import { insertManagerNotification, loadSecurityPolicyWithHash } from './ledger-helpers.ts';

function getCompanyOutstandingArMinor(
  db: DatabaseSync,
  companyProfileId: number,
  excludeFolioId: number
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(le.amount_minor), 0) AS total
       FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       WHERE fw.window_no = 2
         AND fw.payer_profile_id = ?
         AND fw.folio_id != ?`
    )
    .get(companyProfileId, excludeFolioId) as { total: number };
  return Math.max(0, row.total);
}

export function checkOutReservation(
  db: DatabaseSync,
  params: {
    readonly reservationId: number;
    readonly actorUserId: number;
    readonly actorRole?: UserRole;
    readonly isOpenFolio?: boolean;
    readonly managerPin?: string;
    readonly reason?: string;
    readonly now?: Date;
  }
): {
  readonly reservationId: number;
  readonly status: 'CHECKED_OUT';
  readonly folioStatus: 'OPEN' | 'SETTLED';
  readonly isOpenFolio: boolean;
  readonly roomId: number;
  readonly checkedOutAt: string;
} {
  return withTransaction(db, () => {
    const propertyId = resolveReservationPropertyId(db, params.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const res = db
      .prepare(`SELECT id, confirmation_no, status, room_id, departure_date FROM reservations WHERE id = ?`)
      .get(params.reservationId) as
      | { id: number; confirmation_no: string; status: ReservationStatus; room_id: number | null; departure_date: string }
      | undefined;
    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${params.reservationId} introuvable.`);
    assertReservationTransition(res.status, 'CHECKED_OUT');
    if (res.room_id === null) throw new Error('CHECK_OUT_NO_ROOM: chambre manquante.');

    const isEarlyCheckout = businessDate < res.departure_date;
    let summary = getFolioSummary(db, res.id);
    const { managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
    const pinVerified = verifyManagerPin(params.managerPin, managerPinHash);

    // Contre-passation des nuits futures deja publiees (check-out anticipe).
    // Sans cela, les nuits annulees en inventaire resteraient facturees au client
    // et comptabilisees dans le CA.
    const reversedEntryIds: number[] = [];
    let reversedNightsMinor = 0;
    if (isEarlyCheckout) {
      const reversal = reversePostedNights(db, res.id, {
        fromDateExclusive: businessDate,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole ?? 'MANAGER',
        reasonCode: 'EARLY_CHECKOUT_REVERSAL',
      });
      reversedEntryIds.push(...reversal.reversedEntryIds);
      reversedNightsMinor = reversal.reversedMinor;
      if (reversal.reversedEntryIds.length > 0) summary = getFolioSummary(db, res.id);
    }

    let openFolioGranted = false;
    const win1 = summary.windows.find((w) => w.windowNo === 1);
    const win2 = summary.windows.find((w) => w.windowNo === 2);

    if (win1 && win1.balanceMinor !== 0) {
      if (params.isOpenFolio === true) {
        if (!pinVerified) {
          throw new Error(
            `MANAGER_PIN_REQUIRED: Open Folio exige un X-Manager-PIN valide (solde Fenetre 1 = ${win1.balanceMinor} centimes).`
          );
        }
        openFolioGranted = true;
      } else {
        throw new Error(
          `CHECK_OUT_UNSETTLED_FOLIO: solde fenetre 1 non nul (${win1.balanceMinor} centimes). Soldez le folio ou debloquez Open Folio par X-Manager-PIN.`
        );
      }
    }

    if (win2 && win2.balanceMinor !== 0) {
      if (!win2.directBillEnabled) {
        if (params.isOpenFolio === true) {
          if (!pinVerified) {
            throw new Error(
              `MANAGER_PIN_REQUIRED: Open Folio exige un X-Manager-PIN valide (solde Fenetre 2 = ${win2.balanceMinor} centimes).`
            );
          }
          openFolioGranted = true;
        } else {
          throw new Error(
            `CHECK_OUT_UNSETTLED_FOLIO: solde fenetre 2 non nul (${win2.balanceMinor} centimes) sans convention Direct Bill active.`
          );
        }
      } else if (hasColumn(db, 'profiles', 'credit_limit_minor')) {
        const company = db
          .prepare(`SELECT credit_limit_minor, last_name FROM profiles WHERE id = ?`)
          .get(win2.payerProfileId) as { credit_limit_minor: number | null; last_name: string } | undefined;
        if (company && company.credit_limit_minor !== null) {
          const priorAr = getCompanyOutstandingArMinor(db, win2.payerProfileId, summary.folioId);
          const projectedAr = priorAr + Math.max(0, win2.balanceMinor);
          if (projectedAr > company.credit_limit_minor) {
            if (!pinVerified) {
              throw new Error(
                `AR_CREDIT_LIMIT_EXCEEDED: plafond AR societe ${company.last_name} depasse (${projectedAr} > ${company.credit_limit_minor} centimes). X-Manager-PIN requis.`
              );
            }
            insertManagerNotification(db, {
              propertyId,
              eventType: 'AR_CREDIT_OVERRIDE',
              severity: 'CRITICAL',
              actorUserId: params.actorUserId,
              entityType: 'reservations',
              entityId: res.id,
              message: `Depassement plafond AR ${company.last_name} (${projectedAr}/${company.credit_limit_minor} centimes) debloque par PIN Gerant sur ${res.confirmation_no}.`,
            });
          }
        }
      }
    }

    const checkedOutAt = nowAlgiersIso(params.now);
    const roomSync = syncRoomStateForEvent('CHECK_OUT');
    const nextFolioStatus: 'OPEN' | 'SETTLED' = openFolioGranted ? 'OPEN' : 'SETTLED';

    db.prepare(`UPDATE folios SET status = ? WHERE id = ?`).run(nextFolioStatus, summary.folioId);

    if (hasColumn(db, 'reservations', 'is_open_folio')) {
      db.prepare(
        `UPDATE reservations SET status = 'CHECKED_OUT', checked_out_at = ?, is_open_folio = ? WHERE id = ?`
      ).run(checkedOutAt, openFolioGranted ? 1 : 0, res.id);
    } else {
      db.prepare(`UPDATE reservations SET status = 'CHECKED_OUT', checked_out_at = ? WHERE id = ?`).run(
        checkedOutAt,
        res.id
      );
    }

    db.prepare(
      `UPDATE reservation_nights SET status = 'CANCELLED'
       WHERE reservation_id = ? AND stay_date > ? AND status IN ('RESERVED', 'IN_HOUSE')`
    ).run(res.id, businessDate);
    db.prepare(
      `UPDATE reservation_nights SET status = 'COMPLETED'
       WHERE reservation_id = ? AND status IN ('IN_HOUSE', 'RESERVED')`
    ).run(res.id);

    if (hasColumn(db, 'rooms', 'dirty_since')) {
      db.prepare(`UPDATE rooms SET fo_status = ?, hk_status = ?, dirty_since = ? WHERE id = ?`).run(
        roomSync.foStatus,
        roomSync.hkStatus!,
        checkedOutAt,
        res.room_id
      );
    } else {
      db.prepare(`UPDATE rooms SET fo_status = ?, hk_status = ? WHERE id = ?`).run(
        roomSync.foStatus,
        roomSync.hkStatus!,
        res.room_id
      );
    }

    if (openFolioGranted) {
      insertManagerNotification(db, {
        propertyId,
        eventType: 'OPEN_FOLIO_CHECKOUT',
        severity: 'WARNING',
        actorUserId: params.actorUserId,
        entityType: 'reservations',
        entityId: res.id,
        message: `Check-out en Open Folio (${res.confirmation_no}) autorise par PIN Gerant — solde restant ${summary.totalBalanceMinor} centimes.`,
      });
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: res.id,
      action: openFolioGranted ? 'CHECK_OUT_OPEN_FOLIO' : 'CHECK_OUT',
      userId: params.actorUserId,
      payload: {
        confirmationNo: res.confirmation_no,
        roomId: res.room_id,
        folioId: summary.folioId,
        totalBalanceMinor: summary.totalBalanceMinor,
        isOpenFolio: openFolioGranted,
        isEarlyCheckOut: isEarlyCheckout,
        reversedNightsMinor,
        reversedEntryIds,
        reason: params.reason ?? null,
      },
    });

    return {
      reservationId: res.id,
      status: 'CHECKED_OUT',
      folioStatus: nextFolioStatus,
      isOpenFolio: openFolioGranted,
      roomId: res.room_id,
      checkedOutAt,
    };
  });
}
