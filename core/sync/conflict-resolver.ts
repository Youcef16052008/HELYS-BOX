export type SyncResolutionStrategy = 'CRDT_LWW' | 'QUOTA_GUARD' | 'MANUAL_REVIEW';

export interface SyncStateSnapshot {
  readonly updatedAtIso: string;
  readonly foStatus?: string;
  readonly hkStatus?: string;
  readonly isOoo?: boolean;
  readonly roomId?: number | null;
  readonly balanceMinor?: number;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface ConflictResolutionDecision {
  readonly strategy: SyncResolutionStrategy;
  readonly winner: 'LOCAL' | 'REMOTE' | 'REVIEW_REQUIRED';
  readonly needsConflictTicket: boolean;
  readonly reason: string;
}

const PROTECTED_ROOM_STATES = new Set(['OCCUPIED', 'OOO']);

/**
 * Matrice déterministe de résolution de conflits Edge <-> Hub (ID-468).
 * - Préférences client / notes / housekeeping : CRDT LWW avec priorité métier
 *   (`OCCUPIED` / `OOO` ne se fait jamais écraser silencieusement).
 * - Chambres & réservations : QUOTA_GUARD (aucune réservation existante écrasée ;
 *   toute collision sur un même `room_id` ouvre `OVERBOOKING_REVIEW`).
 * - Folios & écritures financières : append-only + MANUAL_REVIEW bloquant le Night Audit.
 */
export function resolveSyncConflict(
  aggregateType: string,
  local: SyncStateSnapshot,
  remote: SyncStateSnapshot
): ConflictResolutionDecision {
  const agg = aggregateType.trim().toUpperCase();

  // 1. Financier : append-only strict, jamais d'écrasement silencieux
  if (agg === 'FOLIO' || agg === 'LEDGER_ENTRY' || agg === 'PAYMENT' || agg === 'INVOICE') {
    if (local.balanceMinor !== undefined && remote.balanceMinor !== undefined && local.balanceMinor !== remote.balanceMinor) {
      return {
        strategy: 'MANUAL_REVIEW',
        winner: 'REVIEW_REQUIRED',
        needsConflictTicket: true,
        reason: 'BALANCE_MISMATCH: ecart de solde detecte entre Edge et Hub (bloque Night Audit).',
      };
    }
    return {
      strategy: 'MANUAL_REVIEW',
      winner: 'REVIEW_REQUIRED',
      needsConflictTicket: true,
      reason: 'FINANCIAL_APPEND_ONLY: verification manuelle requise sur ecriture conflictuelle.',
    };
  }

  // 2. Chambres & réservations : garde anti-surbooking, jamais d'écrasement de la 1re résa
  if (agg === 'RESERVATION' || agg === 'ROOM_ASSIGNMENT') {
    const sameRoom =
      local.roomId !== undefined &&
      local.roomId !== null &&
      remote.roomId !== undefined &&
      remote.roomId !== null &&
      local.roomId === remote.roomId;
    if (sameRoom) {
      return {
        strategy: 'QUOTA_GUARD',
        winner: 'REVIEW_REQUIRED',
        needsConflictTicket: true,
        reason: 'OVERBOOKING_REVIEW: collision concurrente sur la meme chambre entre Edge et Hub.',
      };
    }
    return {
      strategy: 'QUOTA_GUARD',
      winner: 'LOCAL',
      needsConflictTicket: false,
      reason: 'NO_ROOM_COLLISION: les deux reservations coexistent dans le quota.',
    };
  }

  // 3. Préférences / notes / housekeeping : CRDT LWW + priorité OCCUPIED / OOO
  const localProtected =
    local.isOoo === true || (local.foStatus ? PROTECTED_ROOM_STATES.has(local.foStatus.toUpperCase()) : false);
  const remoteProtected =
    remote.isOoo === true || (remote.foStatus ? PROTECTED_ROOM_STATES.has(remote.foStatus.toUpperCase()) : false);

  if (localProtected && !remoteProtected) {
    return {
      strategy: 'CRDT_LWW',
      winner: 'LOCAL',
      needsConflictTicket: true,
      reason: 'PROTECTED_STATE_LOCAL: OCCUPIED/OOO local preserve face a une mise a jour distante.',
    };
  }
  if (remoteProtected && !localProtected) {
    return {
      strategy: 'CRDT_LWW',
      winner: 'REMOTE',
      needsConflictTicket: true,
      reason: 'PROTECTED_STATE_REMOTE: OCCUPIED/OOO distant prioritaire.',
    };
  }

  const localTs = Date.parse(local.updatedAtIso) || 0;
  const remoteTs = Date.parse(remote.updatedAtIso) || 0;
  return {
    strategy: 'CRDT_LWW',
    winner: remoteTs > localTs ? 'REMOTE' : 'LOCAL',
    needsConflictTicket: false,
    reason: remoteTs > localTs ? 'REMOTE_NEWER_LWW' : 'LOCAL_NEWER_LWW',
  };
}
