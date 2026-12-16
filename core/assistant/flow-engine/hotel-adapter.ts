import type {
  CardSeverity,
  EconomatRunwayInput,
  HotelDataReadiness,
  HotelFlowCard,
  HotelFlowResult,
  HotelSnapshot,
  ReservationSnapshot,
  UserRole,
} from './types.ts';
import {
  DEFRAG_HORIZON_DAYS,
  HOTEL_TIMEZONE,
  MAX_DEFRAG_EVALUATIONS,
  addDaysYmd,
  buildHousekeepingWaveCards,
  buildHousekeepingWaves,
  computeRoomPlanDefragCards,
  getAlgiersClock,
} from './defrag-and-waves.ts';

export {
  DEFRAG_HORIZON_DAYS,
  HOTEL_TIMEZONE,
  MAX_DEFRAG_EVALUATIONS,
  addDaysYmd,
  buildHousekeepingWaves,
  computeRoomPlanDefragCards,
  getAlgiersClock,
};

export const MIN_CLOSED_DAYS_HIGH_CONFIDENCE = 14;
export const RESCUE_WINDOW_START_HOUR = 15;
export const RESCUE_WINDOW_END_HOUR = 22;
export const MARGINAL_COST_FLOOR_MULTIPLIER = 1.15;
export const RESCUE_ROUND_STEP_MINOR = 10_000; // 100 DZD = 10 000 centimes
export const ECONOMAT_HORIZON_DAYS = 4; // J..J+3
export const RECEPTION_MAX_CARDS = 3;

const SEVERITY_RANK: Readonly<Record<CardSeverity, number>> = {
  CRITICAL: 3,
  WARNING: 2,
  INFO: 1,
};

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * 1. Garde-fou Cold Start : vérifie >= 14 jours comptables clôturés avant
 * d'émettre des prévisions tarifaires à haute confiance.
 */
export function evaluateHotelDataReadiness(snapshot: HotelSnapshot): HotelDataReadiness {
  const closed = Math.max(0, Math.floor(snapshot.closedBusinessDaysCount));
  const isHighConfidenceReady = closed >= MIN_CLOSED_DAYS_HIGH_CONFIDENCE;
  const confidenceLevel = isHighConfidenceReady ? 'HIGH' : closed >= 7 ? 'MEDIUM' : 'LOW';
  const remaining = Math.max(0, MIN_CLOSED_DAYS_HIGH_CONFIDENCE - closed);

  return {
    closedBusinessDaysCount: closed,
    minRequiredClosedDays: MIN_CLOSED_DAYS_HIGH_CONFIDENCE,
    isHighConfidenceReady,
    confidenceLevel,
    remainingDaysToHighConfidence: remaining,
    reason: isHighConfidenceReady
      ? `Historique suffisant (${closed} clôtures Night Audit) pour prévisions haute confiance.`
      : `Mode démarrage : ${closed}/${MIN_CLOSED_DAYS_HIGH_CONFIDENCE} clôtures Night Audit validées (${remaining} j restants avant prévisions haute confiance).`,
  };
}

/**
 * 2. Distressed Room Rescue (F3) : actif entre 15h et 22h (Africa/Algiers).
 * Exclut les chambres OOO, arrondit à 100 DA et ne descend JAMAIS sous marginalCostMinor * 1.15.
 */
export function buildDistressedRoomRescueCards(snapshot: HotelSnapshot, now: Date): HotelFlowCard[] {
  const { hour } = getAlgiersClock(now);
  if (hour < RESCUE_WINDOW_START_HOUR || hour >= RESCUE_WINDOW_END_HOUR) {
    return [];
  }

  const readiness = evaluateHotelDataReadiness(snapshot);
  const cards: HotelFlowCard[] = [];
  const timeProgress = Math.min(1, Math.max(0, (hour - RESCUE_WINDOW_START_HOUR) / 6));

  for (const rt of snapshot.roomTypes) {
    if (rt.baseRateMinor === null || rt.marginalCostMinor === null || rt.baseRateMinor <= 0) {
      continue;
    }

    const sellableRooms = snapshot.rooms.filter(
      (r) => r.roomTypeId === rt.id && r.isActive && !r.isOooToday
    );
    if (sellableRooms.length === 0) continue;

    const bookedNightsTonight = snapshot.reservationNights.filter(
      (n) =>
        n.stayDate === snapshot.businessDate &&
        n.roomTypeId === rt.id &&
        (n.status === 'RESERVED' || n.status === 'IN_HOUSE')
    ).length;

    const occupiedPhysicalCount = sellableRooms.filter((r) => r.foStatus === 'OCCUPIED').length;
    const soldRooms = Math.max(bookedNightsTonight, occupiedPhysicalCount);
    const unsoldRooms = Math.max(0, sellableRooms.length - soldRooms);
    if (unsoldRooms <= 0) continue;

    const rawFloorMinor = Math.ceil(rt.marginalCostMinor * MARGINAL_COST_FLOOR_MULTIPLIER);
    const floorRateMinor =
      Math.ceil(rawFloorMinor / RESCUE_ROUND_STEP_MINOR) * RESCUE_ROUND_STEP_MINOR;

    const clampedMaxDiscount = Math.min(60, Math.max(0, rt.maxRescueDiscountPct));
    const targetDiscountPct = Math.min(
      clampedMaxDiscount,
      Math.round(clampedMaxDiscount * (0.5 + 0.5 * timeProgress))
    );
    const rawSuggested = Math.round((rt.baseRateMinor * (100 - targetDiscountPct)) / 100);
    const roundedSuggested =
      Math.round(rawSuggested / RESCUE_ROUND_STEP_MINOR) * RESCUE_ROUND_STEP_MINOR;

    const suggestedRateMinor = Math.max(floorRateMinor, roundedSuggested);
    if (suggestedRateMinor >= rt.baseRateMinor || suggestedRateMinor < rawFloorMinor) {
      continue;
    }

    const effectiveDiscountPct = Math.round(
      ((rt.baseRateMinor - suggestedRateMinor) / rt.baseRateMinor) * 100
    );
    const expectedPickup = Math.max(1, Math.ceil(unsoldRooms * 0.4));
    const netUnitMarginMinor = Math.max(0, suggestedRateMinor - rt.marginalCostMinor);
    const estimatedGainMinor = expectedPickup * netUnitMarginMinor;

    cards.push({
      id: `rescue:${snapshot.businessDate}:${rt.code}`,
      source: 'DISTRESSED_ROOM_RESCUE',
      severity: unsoldRooms >= 3 ? 'WARNING' : 'INFO',
      confidence: readiness.confidenceLevel,
      title: `Sauvetage soirée ${rt.code} — ${unsoldRooms} ch. invendues`,
      summary: `Tarif soirée proposé ${Math.round(suggestedRateMinor / 100)} DA (-${effectiveDiscountPct}%, plancher coût marginal respecté).`,
      estimatedGainMinor,
      proposal: {
        kind: 'PUBLISH_RESCUE_RATE',
        roomTypeId: rt.id,
        roomTypeCode: rt.code,
        businessDate: snapshot.businessDate,
        unsoldRooms,
        suggestedRateMinor,
        floorRateMinor,
        discountPct: effectiveDiscountPct,
      },
    });
  }

  return cards;
}

/**
 * 3. Économat Runway F2 : calcule le besoin exact sur J..J+3 (hors bar) et
 * émet un BLOCKER si usableStock + onOrder < confirmedDemand.
 */
export function buildEconomatRunwayInputs(snapshot: HotelSnapshot): EconomatRunwayInput[] {
  const horizonDates = new Set<string>();
  for (let offset = 0; offset < ECONOMAT_HORIZON_DAYS; offset++) {
    horizonDates.add(addDaysYmd(snapshot.businessDate, offset));
  }

  const resById = new Map<number, ReservationSnapshot>(snapshot.reservations.map((r) => [r.id, r]));

  let occupiedRoomNights = 0;
  let breakfastPax = 0;
  for (const night of snapshot.reservationNights) {
    if (!horizonDates.has(night.stayDate)) continue;
    if (night.status !== 'RESERVED' && night.status !== 'IN_HOUSE') continue;
    occupiedRoomNights += 1;
    const res = resById.get(night.reservationId);
    if (res && res.includesBreakfast) {
      breakfastPax += res.adults + res.children;
    }
  }

  let checkoutTurnovers = 0;
  for (const res of snapshot.reservations) {
    if (res.status !== 'CONFIRMED' && res.status !== 'CHECKED_IN') continue;
    if (horizonDates.has(res.departureDate)) checkoutTurnovers += 1;
  }

  let restaurantCovers = 0;
  for (const dateStr of horizonDates) {
    restaurantCovers += Math.max(0, snapshot.restaurantCoversByDate[dateStr] ?? 0);
  }

  const results: EconomatRunwayInput[] = [];
  for (const article of snapshot.economatArticles) {
    if (!article.isActive) continue;

    let usableStock = 0;
    let blockedOrExpiredStock = 0;
    for (const lot of article.lots) {
      if (lot.qtyRemaining <= 0) continue;
      const isExpired = lot.expiryDate !== null && lot.expiryDate < snapshot.businessDate;
      if (lot.isBlocked || isExpired) {
        blockedOrExpiredStock += lot.qtyRemaining;
      } else {
        usableStock += lot.qtyRemaining;
      }
    }

    usableStock = roundQty(usableStock);
    blockedOrExpiredStock = roundQty(blockedOrExpiredStock);

    const driverUnits =
      article.consumptionBasis === 'PER_BREAKFAST_PAX'
        ? breakfastPax
        : article.consumptionBasis === 'PER_OCCUPIED_ROOM_NIGHT'
          ? occupiedRoomNights
          : article.consumptionBasis === 'PER_CHECKOUT_TURNOVER'
            ? checkoutTurnovers
            : restaurantCovers;

    const confirmedDemand = roundQty(driverUnits * article.qtyPerUnit);
    const dailyAvgDemand = confirmedDemand / ECONOMAT_HORIZON_DAYS;
    const safetyBufferQty = roundQty(dailyAvgDemand * article.minSafetyDays);
    const availableWithOrders = roundQty(usableStock + article.onOrderQty);
    const deficitQty = roundQty(Math.max(0, confirmedDemand - availableWithOrders));

    const status: EconomatRunwayInput['status'] =
      availableWithOrders < confirmedDemand
        ? 'BLOCKER'
        : confirmedDemand > 0 && availableWithOrders < confirmedDemand + safetyBufferQty
          ? 'WARNING'
          : 'OK';

    const recommendedOrderQty =
      status === 'OK'
        ? 0
        : Math.ceil(Math.max(0, confirmedDemand + safetyBufferQty - availableWithOrders));

    results.push({
      articleId: article.id,
      articleCode: article.code,
      articleName: article.name,
      category: article.category,
      unit: article.unit,
      consumptionBasis: article.consumptionBasis,
      usableStock,
      blockedOrExpiredStock,
      onOrderQty: article.onOrderQty,
      confirmedDemand,
      safetyBufferQty,
      deficitQty,
      recommendedOrderQty,
      runwayDays: dailyAvgDemand > 0 ? roundQty(availableWithOrders / dailyAvgDemand) : null,
      status,
    });
  }

  return results;
}

export function buildEconomatRunwayCards(snapshot: HotelSnapshot): HotelFlowCard[] {
  const cards: HotelFlowCard[] = [];
  for (const item of buildEconomatRunwayInputs(snapshot)) {
    if (item.status === 'OK') continue;
    cards.push({
      id: `economat:${snapshot.businessDate}:${item.articleCode}`,
      source: 'ECONOMAT_RUNWAY_F2',
      severity: item.status === 'BLOCKER' ? 'CRITICAL' : 'WARNING',
      confidence: 'HIGH',
      title:
        item.status === 'BLOCKER'
          ? `Rupture imminente J..J+3 : ${item.articleName}`
          : `Stock sécurité bas : ${item.articleName}`,
      summary: `Dispo+Cmd ${roundQty(item.usableStock + item.onOrderQty)} ${item.unit} vs besoin confirmé ${item.confirmedDemand} ${item.unit} (commande suggérée : ${item.recommendedOrderQty} ${item.unit}).`,
      estimatedGainMinor: 0,
      proposal: {
        kind: 'CREATE_ECONOMAT_PO',
        articleId: item.articleId,
        articleCode: item.articleCode,
        recommendedOrderQty: item.recommendedOrderQty,
        unit: item.unit,
        urgency: item.status,
      },
    });
  }
  return cards;
}

/**
 * 6. Cloisonnement RBAC strict par rôle :
 * - ADMIN / MANAGER / AUDITOR : accès complet + ROI
 * - RECEPTION : uniquement HOUSEKEEPING_WAVES + ROOM_PLAN_DEFRAG (max 3 cartes, estimatedGainMinor = 0)
 * - HOUSEKEEPING : uniquement housekeepingWaves (0 carte financière)
 */
export function getHotelFlowForRole(
  snapshot: HotelSnapshot,
  role: UserRole,
  now: Date
): HotelFlowResult {
  const readiness = evaluateHotelDataReadiness(snapshot);
  const housekeepingWaves = buildHousekeepingWaves(snapshot, now);

  if (role === 'HOUSEKEEPING') {
    return { role, businessDate: snapshot.businessDate, readiness, cards: [], housekeepingWaves };
  }

  const hkCards = buildHousekeepingWaveCards(housekeepingWaves);
  const defragCards = computeRoomPlanDefragCards(snapshot);

  if (role === 'RECEPTION') {
    const receptionCards = [...hkCards, ...defragCards]
      .slice(0, RECEPTION_MAX_CARDS)
      .map((card) => ({ ...card, estimatedGainMinor: 0 }));
    return { role, businessDate: snapshot.businessDate, readiness, cards: receptionCards, housekeepingWaves };
  }

  const rescueCards = buildDistressedRoomRescueCards(snapshot, now);
  const economatCards = buildEconomatRunwayCards(snapshot);
  const allCards = [...rescueCards, ...economatCards, ...defragCards, ...hkCards].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    return sevDiff !== 0 ? sevDiff : b.estimatedGainMinor - a.estimatedGainMinor;
  });

  return { role, businessDate: snapshot.businessDate, readiness, cards: allCards, housekeepingWaves };
}
