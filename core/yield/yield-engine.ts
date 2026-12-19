/**
 * Moteur pur Yield Management & Revenue Science (ID-091..110).
 * Montants strictement en centimes entiers (`minor`).
 */

export interface GroupDisplacementInput {
  readonly groupRooms: number;
  readonly groupNights: number;
  readonly groupRateMinor: number;
  readonly ancillaryMiceFbRevenueMinor: number;
  readonly variableCostPerRoomNightMinor: number;
  readonly displacedTransientRooms: number;
  readonly transientBarRateMinor: number;
}

export interface GroupDisplacementResult {
  readonly groupNetMarginMinor: number;
  readonly displacedTransientMarginMinor: number;
  readonly netGainMinor: number;
  readonly recommendedAccept: boolean;
}

/**
 * Calcule si un bloc groupe (avec recettes annexes MICE/F&B) dégage une marge
 * nette supérieure aux clients individuels évincés au tarif BAR (ID-103).
 */
export function evaluateGroupDisplacement(
  input: GroupDisplacementInput
): GroupDisplacementResult {
  const groupRoomNights = input.groupRooms * input.groupNights;
  const groupRevenue = groupRoomNights * input.groupRateMinor + input.ancillaryMiceFbRevenueMinor;
  const groupVariableCost = groupRoomNights * input.variableCostPerRoomNightMinor;
  const groupNetMarginMinor = groupRevenue - groupVariableCost;

  const displacedNights = input.displacedTransientRooms * input.groupNights;
  const displacedRevenue = displacedNights * input.transientBarRateMinor;
  const displacedCost = displacedNights * input.variableCostPerRoomNightMinor;
  const displacedTransientMarginMinor = displacedRevenue - displacedCost;

  const netGainMinor = groupNetMarginMinor - displacedTransientMarginMinor;
  return {
    groupNetMarginMinor,
    displacedTransientMarginMinor,
    netGainMinor,
    recommendedAccept: netGainMinor >= 0,
  };
}

export interface BarTierDefinition {
  readonly tierNo: number;
  readonly occupancyMinPct: number;
  readonly rateMinor: number;
  readonly minLos: number;
  readonly cta: boolean;
  readonly ctd: boolean;
}

/**
 * Recommande le palier BAR parmi 12 niveaux selon l'occupation prévisionnelle
 * et le plancher événementiel (`eventMinTierNo`).
 */
export function recommendBarTier(
  occupancyPct: number,
  tiers: readonly BarTierDefinition[],
  eventMinTierNo = 1
): BarTierDefinition | null {
  if (tiers.length === 0) return null;
  const sorted = [...tiers].sort((a, b) => a.tierNo - b.tierNo);
  let chosen = sorted[0];
  for (const t of sorted) {
    if (occupancyPct >= t.occupancyMinPct && t.tierNo >= chosen.tierNo) {
      chosen = t;
    }
  }
  const eventTier = sorted.find((t) => t.tierNo >= eventMinTierNo);
  if (eventTier && eventTier.tierNo > chosen.tierNo) {
    chosen = eventTier;
  }
  return chosen;
}

export function computeAdvancedHotelKpis(input: {
  readonly availableRoomNights: number;
  readonly occupiedRoomNights: number;
  readonly roomRevenueMinor: number;
  readonly totalOperatingRevenueMinor: number; // rooms + F&B + MICE + Spa
  readonly gopMinor: number;
}) {
  const avail = Math.max(1, input.availableRoomNights);
  const occ = Math.max(1, input.occupiedRoomNights);
  return {
    adrMinor: Math.round(input.roomRevenueMinor / occ),
    revParMinor: Math.round(input.roomRevenueMinor / avail),
    tRevParMinor: Math.round(input.totalOperatingRevenueMinor / avail),
    gopParMinor: Math.round(input.gopMinor / avail),
  };
}
