import type {
  HotelFlowCard,
  HotelSnapshot,
  HousekeepingWaveItem,
  HousekeepingWavesResult,
  ReservationSnapshot,
  VipLevel,
} from './types.ts';

export const HOTEL_TIMEZONE = 'Africa/Algiers';
export const DEFRAG_HORIZON_DAYS = 14;
export const MAX_DEFRAG_EVALUATIONS = 500;

const VIP_RANK: Readonly<Record<VipLevel, number>> = {
  VIP3: 3,
  VIP2: 2,
  VIP1: 1,
  NONE: 0,
};

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getAlgiersClock(now: Date): { hour: number; minute: number; minutesOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: HOTEL_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return { hour, minute, minutesOfDay: hour * 60 + minute };
}

function parseEtaMinutes(eta: string | null): number | null {
  if (!eta) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(eta.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/**
 * 4. Défragmentation Room Plan : déplace uniquement des réservations CONFIRMED
 * non verrouillées (isRoomLocked === false) pour résorber les trous orphelins d'une nuit.
 * Budget strict MAX_DEFRAG_EVALUATIONS = 500. Ne touche JAMAIS aux CHECKED_IN.
 */
export function computeRoomPlanDefragCards(
  snapshot: HotelSnapshot,
  options?: { maxEvaluations?: number; statsOut?: { evaluations: number } }
): HotelFlowCard[] {
  const budget = Math.min(
    MAX_DEFRAG_EVALUATIONS,
    Math.max(1, options?.maxEvaluations ?? MAX_DEFRAG_EVALUATIONS)
  );
  let evaluations = 0;

  const horizon: string[] = [];
  for (let i = 0; i < DEFRAG_HORIZON_DAYS; i++) {
    horizon.push(addDaysYmd(snapshot.businessDate, i));
  }
  const horizonSet = new Set(horizon);

  const occupancy = new Map<number, Map<string, number>>();
  for (const room of snapshot.rooms) {
    if (room.isActive && !room.isOooToday) {
      occupancy.set(room.id, new Map<string, number>());
    }
  }

  const stayDatesByRes = new Map<number, string[]>();
  for (const night of snapshot.reservationNights) {
    if (night.roomId === null) continue;
    if (night.status !== 'RESERVED' && night.status !== 'IN_HOUSE') continue;
    if (!horizonSet.has(night.stayDate)) continue;
    const roomMap = occupancy.get(night.roomId);
    if (roomMap) roomMap.set(night.stayDate, night.reservationId);
    const list = stayDatesByRes.get(night.reservationId) ?? [];
    list.push(night.stayDate);
    stayDatesByRes.set(night.reservationId, list);
  }

  const resById = new Map<number, ReservationSnapshot>(snapshot.reservations.map((r) => [r.id, r]));
  const roomTypeRate = new Map<number, number>(
    snapshot.roomTypes.map((rt) => [rt.id, rt.baseRateMinor ?? 0])
  );

  const countOrphans = (roomId: number): number => {
    const occ = occupancy.get(roomId);
    if (!occ) return 0;
    let count = 0;
    for (let i = 1; i < horizon.length - 1; i++) {
      if (!occ.has(horizon[i]) && occ.has(horizon[i - 1]) && occ.has(horizon[i + 1])) {
        count += 1;
      }
    }
    return count;
  };

  const roomsByType = new Map<number, number[]>();
  for (const room of snapshot.rooms) {
    if (!room.isActive || room.isOooToday) continue;
    const arr = roomsByType.get(room.roomTypeId) ?? [];
    arr.push(room.id);
    roomsByType.set(room.roomTypeId, arr);
  }

  const cards: HotelFlowCard[] = [];
  const movedReservations = new Set<number>();

  outer: for (const [roomTypeId, roomIds] of roomsByType.entries()) {
    if (roomIds.length < 2) continue;
    for (const roomId of roomIds) {
      const occ = occupancy.get(roomId);
      if (!occ) continue;

      for (let i = 1; i < horizon.length - 1; i++) {
        if (evaluations >= budget) break outer;
        const orphanDate = horizon[i];
        const prevResId = occ.get(horizon[i - 1]);
        const nextResId = occ.get(horizon[i + 1]);
        if (occ.has(orphanDate) || prevResId === undefined || nextResId === undefined) continue;

        for (const resId of [nextResId, prevResId]) {
          if (evaluations >= budget) break outer;
          if (movedReservations.has(resId)) continue;
          const res = resById.get(resId);
          if (!res || res.status !== 'CONFIRMED' || res.isRoomLocked || res.roomId !== roomId) {
            continue;
          }
          const stayDates = (stayDatesByRes.get(resId) ?? []).slice().sort();
          if (stayDates.length === 0) continue;

          for (const targetRoomId of roomIds) {
            if (targetRoomId === roomId) continue;
            if (evaluations >= budget) break outer;
            evaluations += 1;

            const targetOcc = occupancy.get(targetRoomId);
            if (!targetOcc || stayDates.some((d) => targetOcc.has(d))) continue;

            const beforeOrphans = countOrphans(roomId) + countOrphans(targetRoomId);
            for (const d of stayDates) {
              occ.delete(d);
              targetOcc.set(d, resId);
            }
            const afterOrphans = countOrphans(roomId) + countOrphans(targetRoomId);

            if (afterOrphans < beforeOrphans) {
              movedReservations.add(resId);
              const fromRoom = snapshot.rooms.find((r) => r.id === roomId);
              const toRoom = snapshot.rooms.find((r) => r.id === targetRoomId);
              cards.push({
                id: `defrag:${snapshot.businessDate}:${res.confirmationNo}`,
                source: 'ROOM_PLAN_DEFRAG',
                severity: 'INFO',
                confidence: 'HIGH',
                title: `Défragmentation ${res.confirmationNo} (${fromRoom?.roomNumber ?? roomId} → ${toRoom?.roomNumber ?? targetRoomId})`,
                summary: `Supprime un trou orphelin d'une nuit le ${orphanDate} sans toucher aux séjours en cours.`,
                estimatedGainMinor: roomTypeRate.get(roomTypeId) ?? 0,
                proposal: {
                  kind: 'MOVE_PREBLOCK',
                  reservationId: res.id,
                  confirmationNo: res.confirmationNo,
                  fromRoomId: roomId,
                  toRoomId: targetRoomId,
                  stayDates,
                  eliminatesOrphanDate: orphanDate,
                },
              });
              break;
            }
            for (const d of stayDates) {
              targetOcc.delete(d);
              occ.set(d, resId);
            }
          }
        }
      }
    }
  }

  if (options?.statsOut) options.statsOut.evaluations = evaluations;
  return cards;
}

/**
 * 5. Housekeeping Wave Scheduler : classe DIRTY/PICKUP en 3 vagues
 * Vague 1 : Queue réception > VIP / ETA < 2h
 * Vague 2 : Arrivées du jour
 * Vague 3 : Recouches & vacantes regroupées par étage
 */
export function buildHousekeepingWaves(
  snapshot: HotelSnapshot,
  now: Date
): HousekeepingWavesResult {
  const nowMinutes = getAlgiersClock(now).minutesOfDay;
  const arrivalByRoomId = new Map<number, ReservationSnapshot>();

  for (const res of snapshot.reservations) {
    if (res.roomId !== null && res.status === 'CONFIRMED' && res.arrivalDate === snapshot.businessDate) {
      arrivalByRoomId.set(res.roomId, res);
    }
  }

  const wave1: HousekeepingWaveItem[] = [];
  const wave2: HousekeepingWaveItem[] = [];
  const wave3: HousekeepingWaveItem[] = [];

  for (const room of snapshot.rooms) {
    if (!room.isActive || room.isOooToday) continue;
    if (room.hkStatus !== 'DIRTY' && room.hkStatus !== 'PICKUP') continue;

    const arrival = arrivalByRoomId.get(room.id) ?? null;
    const etaMinutes = parseEtaMinutes(arrival?.eta ?? null);
    const isEtaUnder2h = etaMinutes !== null && etaMinutes - nowMinutes <= 120;
    const isVip = arrival !== null && arrival.vipLevel !== 'NONE';
    const isInQueue = arrival !== null && arrival.queueEnteredAt !== null;

    if (isInQueue || isVip || isEtaUnder2h) {
      wave1.push({
        roomId: room.id,
        roomNumber: room.roomNumber,
        roomTypeCode: room.roomTypeCode,
        floor: room.floor,
        hkStatus: room.hkStatus,
        foStatus: room.foStatus,
        wave: 1,
        priorityReason: isInQueue
          ? 'Client en file d’attente réception (Queue)'
          : isVip
            ? `Arrivée ${arrival?.vipLevel}`
            : `Arrivée imminente (ETA ${arrival?.eta})`,
        vipLevel: arrival?.vipLevel ?? 'NONE',
        nextArrivalEta: arrival?.eta ?? null,
        queueEnteredAt: arrival?.queueEnteredAt ?? null,
      });
    } else if (arrival !== null) {
      wave2.push({
        roomId: room.id,
        roomNumber: room.roomNumber,
        roomTypeCode: room.roomTypeCode,
        floor: room.floor,
        hkStatus: room.hkStatus,
        foStatus: room.foStatus,
        wave: 2,
        priorityReason: arrival.eta ? `Arrivée du jour (ETA ${arrival.eta})` : 'Arrivée du jour',
        vipLevel: arrival.vipLevel,
        nextArrivalEta: arrival.eta,
        queueEnteredAt: null,
      });
    } else {
      wave3.push({
        roomId: room.id,
        roomNumber: room.roomNumber,
        roomTypeCode: room.roomTypeCode,
        floor: room.floor,
        hkStatus: room.hkStatus,
        foStatus: room.foStatus,
        wave: 3,
        priorityReason: room.foStatus === 'OCCUPIED' ? 'Recouche' : 'Vacante à remettre propre',
        vipLevel: 'NONE',
        nextArrivalEta: null,
        queueEnteredAt: null,
      });
    }
  }

  wave1.sort((a, b) => {
    const qDiff = (b.queueEnteredAt !== null ? 1 : 0) - (a.queueEnteredAt !== null ? 1 : 0);
    if (qDiff !== 0) return qDiff;
    if (a.queueEnteredAt && b.queueEnteredAt && a.queueEnteredAt !== b.queueEnteredAt) {
      return a.queueEnteredAt.localeCompare(b.queueEnteredAt);
    }
    const vipDiff = VIP_RANK[b.vipLevel] - VIP_RANK[a.vipLevel];
    if (vipDiff !== 0) return vipDiff;
    const etaDiff = (parseEtaMinutes(a.nextArrivalEta) ?? 9999) - (parseEtaMinutes(b.nextArrivalEta) ?? 9999);
    return etaDiff !== 0 ? etaDiff : a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
  });

  wave2.sort((a, b) => {
    const etaDiff = (parseEtaMinutes(a.nextArrivalEta) ?? 9999) - (parseEtaMinutes(b.nextArrivalEta) ?? 9999);
    if (etaDiff !== 0) return etaDiff;
    const floorCmp = a.floor.localeCompare(b.floor, undefined, { numeric: true });
    return floorCmp !== 0 ? floorCmp : a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
  });

  wave3.sort((a, b) => {
    const floorCmp = a.floor.localeCompare(b.floor, undefined, { numeric: true });
    return floorCmp !== 0 ? floorCmp : a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
  });

  return {
    businessDate: snapshot.businessDate,
    wave1,
    wave2,
    wave3,
    totalDirtyRooms: wave1.length + wave2.length + wave3.length,
  };
}

export function buildHousekeepingWaveCards(waves: HousekeepingWavesResult): HotelFlowCard[] {
  const cards: HotelFlowCard[] = [];
  if (waves.wave1.length > 0) {
    cards.push({
      id: `hk-wave:${waves.businessDate}:1`,
      source: 'HOUSEKEEPING_WAVES',
      severity: 'CRITICAL',
      confidence: 'HIGH',
      title: `Vague 1 Ménage Urgent (${waves.wave1.length} ch.)`,
      summary: `Priorité Queue/VIP/ETA<2h : ${waves.wave1.map((r) => r.roomNumber).join(', ')}.`,
      estimatedGainMinor: 0,
      proposal: {
        kind: 'DISPATCH_HOUSEKEEPING_WAVE',
        wave: 1,
        roomIds: waves.wave1.map((r) => r.roomId),
        roomNumbers: waves.wave1.map((r) => r.roomNumber),
      },
    });
  }
  if (waves.wave2.length > 0) {
    cards.push({
      id: `hk-wave:${waves.businessDate}:2`,
      source: 'HOUSEKEEPING_WAVES',
      severity: 'WARNING',
      confidence: 'HIGH',
      title: `Vague 2 Arrivées du jour (${waves.wave2.length} ch.)`,
      summary: `Chambres à préparer avant check-in : ${waves.wave2.map((r) => r.roomNumber).join(', ')}.`,
      estimatedGainMinor: 0,
      proposal: {
        kind: 'DISPATCH_HOUSEKEEPING_WAVE',
        wave: 2,
        roomIds: waves.wave2.map((r) => r.roomId),
        roomNumbers: waves.wave2.map((r) => r.roomNumber),
      },
    });
  }
  return cards;
}
