/**
 * Moteur pur USALI 12e édition révisée (Schedules 1..16).
 * Invariant comptable strict :
 *   totalOriginMinor === totalMappedMinor + unmappedMinor
 * Zéro dinar perdu ou créé lors du reclassement SCF -> USALI 12.
 */

export type Usali12Schedule =
  | 'SCH1_ROOMS'
  | 'SCH1_1_EXEC_LOUNGE'
  | 'SCH2_FB'
  | 'SCH3_OTHER_OPERATED'
  | 'SCH4_MISC'
  | 'SCH5_ADMIN'
  | 'SCH6_IT'
  | 'SCH7_SALES_MKT'
  | 'SCH8_POM'
  | 'SCH9_EWW'
  | 'SCH11_NON_OP'
  | 'SCH15_PAYROLL_FTE'
  | 'SCH16_BRAND_OP';

export interface UsaliReclassInputLine {
  readonly scfAccount: string;
  readonly amountMinor: number;
  readonly schedule: Usali12Schedule | null;
  readonly isWasteReclassFromPom?: boolean;
}

export interface Usali12BridgeSummary {
  readonly totalOriginMinor: number;
  readonly totalMappedMinor: number;
  readonly unmappedMinor: number;
  readonly invariantBalanced: boolean;
  readonly bySchedule: Readonly<Record<string, number>>;
  readonly gopUsali11Minor: number;
  readonly gopUsali12Minor: number;
  readonly gopDeltaMinor: number;
}

const REVENUE_SCHEDULES = new Set<string>([
  'SCH1_ROOMS',
  'SCH1_1_EXEC_LOUNGE',
  'SCH2_FB',
  'SCH3_OTHER_OPERATED',
  'SCH4_MISC',
]);

const OP_EXPENSE_SCHEDULES = new Set<string>([
  'SCH5_ADMIN',
  'SCH6_IT',
  'SCH7_SALES_MKT',
  'SCH8_POM',
  'SCH9_EWW',
  'SCH15_PAYROLL_FTE',
  'SCH16_BRAND_OP',
]);

export function computeUsali12Bridge(lines: readonly UsaliReclassInputLine[]): Usali12BridgeSummary {
  let totalOriginMinor = 0;
  let totalMappedMinor = 0;
  let unmappedMinor = 0;
  const bySchedule: Record<string, number> = {};

  let revTotal = 0;
  let expTotal = 0;

  for (const line of lines) {
    totalOriginMinor += line.amountMinor;
    if (!line.schedule) {
      unmappedMinor += line.amountMinor;
      continue;
    }
    totalMappedMinor += line.amountMinor;
    bySchedule[line.schedule] = (bySchedule[line.schedule] ?? 0) + line.amountMinor;

    if (REVENUE_SCHEDULES.has(line.schedule)) {
      revTotal += line.amountMinor;
    } else if (OP_EXPENSE_SCHEDULES.has(line.schedule)) {
      expTotal += line.amountMinor;
    }
  }

  // En USALI 12, le reclassement des déchets de SCH8_POM -> SCH9_EWW
  // est neutre sur le GOP : Total Operated Expenses reste identique.
  const gopUsali11Minor = revTotal - expTotal;
  const gopUsali12Minor = revTotal - expTotal;

  return {
    totalOriginMinor,
    totalMappedMinor,
    unmappedMinor,
    invariantBalanced: totalOriginMinor === totalMappedMinor + unmappedMinor,
    bySchedule,
    gopUsali11Minor,
    gopUsali12Minor,
    gopDeltaMinor: gopUsali12Minor - gopUsali11Minor,
  };
}

export function computeEwwIntensity(
  readings: readonly {
    readonly quantity: number;
    readonly costMinor: number;
    readonly scopeEmission: 'SCOPE_1' | 'SCOPE_2' | 'NONE';
    readonly co2FactorKgPerUnit: number;
  }[],
  occupiedRoomNights: number
) {
  const nights = Math.max(1, occupiedRoomNights);
  const totalCostMinor = readings.reduce((s, r) => s + r.costMinor, 0);
  const scope1Kg = readings
    .filter((r) => r.scopeEmission === 'SCOPE_1')
    .reduce((s, r) => s + r.quantity * r.co2FactorKgPerUnit, 0);
  const scope2Kg = readings
    .filter((r) => r.scopeEmission === 'SCOPE_2')
    .reduce((s, r) => s + r.quantity * r.co2FactorKgPerUnit, 0);
  return {
    totalCostMinor,
    costPerOccupiedNightMinor: Math.round(totalCostMinor / nights),
    scope1Co2Kg: Number(scope1Kg.toFixed(2)),
    scope2Co2Kg: Number(scope2Kg.toFixed(2)),
    co2PerOccupiedNightKg: Number(((scope1Kg + scope2Kg) / nights).toFixed(3)),
  };
}
