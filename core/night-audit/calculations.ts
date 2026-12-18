import { createHash } from 'node:crypto';
import type { DailyHotelKpis } from './types.ts';

export interface DailyKpiInput {
  readonly totalActiveRooms: number;
  readonly oooRooms: number;
  readonly occupiedRooms: number;
  readonly roomRevenueMinor: number;
  readonly otherRevenueMinor: number;
  readonly paymentsCollectedMinor: number;
  readonly totalStayNights: number;
  readonly stayCount: number;
}

/**
 * Calcule les KPIs hôteliers officiels (OCC%, ADR, RevPAR, TrevPAR, ALOS)
 * en arithmétique entière fiable (montants en centimes, 0 flottant monétaire).
 */
export function computeDailyHotelKpis(input: DailyKpiInput): DailyHotelKpis {
  const totalActiveRooms = Math.max(0, Math.trunc(input.totalActiveRooms));
  const oooRooms = Math.min(totalActiveRooms, Math.max(0, Math.trunc(input.oooRooms)));
  const sellableRooms = Math.max(0, totalActiveRooms - oooRooms);
  const occupiedRooms = Math.max(0, Math.trunc(input.occupiedRooms));
  const roomRevenueMinor = Math.trunc(input.roomRevenueMinor);
  const otherRevenueMinor = Math.trunc(input.otherRevenueMinor);
  const totalRevenueMinor = roomRevenueMinor + otherRevenueMinor;
  const paymentsCollectedMinor = Math.trunc(input.paymentsCollectedMinor);

  const effectiveOccupiedRooms = Math.min(occupiedRooms, sellableRooms);
  const occupancyPct =
    sellableRooms > 0
      ? Math.round((effectiveOccupiedRooms / sellableRooms) * 10_000) / 100
      : occupiedRooms > 0
        ? 100
        : 0;
  const adrMinor = occupiedRooms > 0 ? Math.round(roomRevenueMinor / occupiedRooms) : 0;
  const revParMinor = sellableRooms > 0 ? Math.round(roomRevenueMinor / sellableRooms) : 0;
  const trevParMinor = sellableRooms > 0 ? Math.round(totalRevenueMinor / sellableRooms) : 0;
  const alosNights =
    input.stayCount > 0 ? Math.round((input.totalStayNights / input.stayCount) * 100) / 100 : 0;

  return {
    totalActiveRooms,
    oooRooms,
    sellableRooms,
    occupiedRooms,
    occupancyPct,
    roomRevenueMinor,
    otherRevenueMinor,
    totalRevenueMinor,
    adrMinor,
    revParMinor,
    trevParMinor,
    alosNights,
    paymentsCollectedMinor,
  };
}

export interface NightAuditHashInput {
  readonly businessDate: string;
  readonly prevHash: string | null;
  readonly ranByUserId: number;
  readonly summaryJson: string;
  readonly ledgerLastChainSeq: number;
  readonly ledgerLastHash: string | null;
}

/**
 * Empreinte SHA-256 chaînée scellant irréversiblement une clôture Night Audit.
 */
export function computeNightAuditHash(input: NightAuditHashInput): string {
  const canonical = [
    input.businessDate,
    input.prevHash ?? 'GENESIS_NIGHT_AUDIT',
    String(input.ranByUserId),
    String(input.ledgerLastChainSeq),
    input.ledgerLastHash ?? 'GENESIS_LEDGER',
    input.summaryJson,
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export interface PrecheckGateInput {
  readonly alreadyCompleted: boolean;
  readonly hasRoomTransactionCode: boolean;
  readonly openCashiersCount: number;
  readonly pendingArrivalsCount: number;
  readonly overdueDeparturesCount: number;
  readonly allowOverdueDepartures?: boolean;
}

export interface PrecheckGateResult {
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly canRun: boolean;
}

/**
 * Évalue les prérequis de clôture Night Audit :
 * - bloque une double clôture sur la même business_date,
 * - bloque l'absence de code transaction hébergement,
 * - bloque les départs en retard (sauf dérogation explicite tracée),
 * - avertit pour les caisses ouvertes (auto-fermées) et arrivées en attente (No-Show).
 */
export function evaluatePrecheckReadiness(input: PrecheckGateInput): PrecheckGateResult {
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (input.alreadyCompleted) {
    blockers.push('NIGHT_AUDIT_ALREADY_COMPLETED: cette journee comptable est deja cloturee et scellee.');
  }
  if (!input.hasRoomTransactionCode) {
    blockers.push('ROOM_TX_CODE_MISSING: aucun code transaction hebergement configure.');
  }
  if (input.overdueDeparturesCount > 0) {
    if (input.allowOverdueDepartures) {
      warnings.push(
        `OVERDUE_DEPARTURES_OVERRIDE: ${input.overdueDeparturesCount} depart(s) en retard maintenu(s) en maison par derogation.`
      );
    } else {
      blockers.push(
        `OVERDUE_DEPARTURES_BLOCKER: ${input.overdueDeparturesCount} depart(s) prevu(s) non effectue(s) avant cloture.`
      );
    }
  }
  if (input.openCashiersCount > 0) {
    warnings.push(
      `OPEN_CASHIERS_AUTO_CLOSE: ${input.openCashiersCount} session(s) de caisse ouverte(s) seront fermees automatiquement.`
    );
  }
  if (input.pendingArrivalsCount > 0) {
    warnings.push(
      `PENDING_ARRIVALS_NO_SHOW: ${input.pendingArrivalsCount} arrivee(s) non presentee(s) seront basculee(s) en NO_SHOW.`
    );
  }

  return {
    blockers,
    warnings,
    canRun: blockers.length === 0,
  };
}
