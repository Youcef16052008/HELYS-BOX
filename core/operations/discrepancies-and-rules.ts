export type PhysicalOccupancyStatus = 'VACANT' | 'OCCUPIED';
export type RoomDiscrepancyType = 'SLEEP' | 'SKIP' | 'PERSONS';

export interface RoomDiscrepancyInput {
  readonly roomId: number;
  readonly roomNumber: string;
  readonly foStatus: PhysicalOccupancyStatus;
  readonly pmsAdults: number;
  readonly pmsChildren: number;
  readonly hkReportedOccupancy: PhysicalOccupancyStatus | null;
  readonly hkReportedPersons: number | null;
}

export interface RoomDiscrepancyResult {
  readonly roomId: number;
  readonly roomNumber: string;
  readonly discrepancyType: RoomDiscrepancyType;
  readonly severity: 'WARNING' | 'CRITICAL';
  readonly foStatus: PhysicalOccupancyStatus;
  readonly hkReportedOccupancy: PhysicalOccupancyStatus;
  readonly pmsPersons: number;
  readonly hkReportedPersons: number | null;
  readonly message: string;
}

/**
 * Règle R7 (Contre-contrôle physique étages - Spec v1.1) :
 * - SLEEP   : Étage déclare OCCUPIED alors que le PMS indique VACANT (risque d'occupation non facturée).
 * - SKIP    : Étage déclare VACANT alors que le PMS indique OCCUPIED (risque de départ sans règlement).
 * - PERSONS : Les deux indiquent OCCUPIED, mais le nombre de personnes constaté diffère du PMS.
 */
export function evaluateRoomDiscrepancy(input: RoomDiscrepancyInput): RoomDiscrepancyResult | null {
  if (!input.hkReportedOccupancy) return null;

  const pmsPersons = Math.max(0, input.pmsAdults + input.pmsChildren);

  if (input.foStatus === 'VACANT' && input.hkReportedOccupancy === 'OCCUPIED') {
    return {
      roomId: input.roomId,
      roomNumber: input.roomNumber,
      discrepancyType: 'SLEEP',
      severity: 'CRITICAL',
      foStatus: input.foStatus,
      hkReportedOccupancy: input.hkReportedOccupancy,
      pmsPersons,
      hkReportedPersons: input.hkReportedPersons,
      message: `Ecart SLEEP chambre ${input.roomNumber}: etage signale OCCUPEE (${input.hkReportedPersons ?? '?'} pers.) alors que PMS est VACANTE.`,
    };
  }

  if (input.foStatus === 'OCCUPIED' && input.hkReportedOccupancy === 'VACANT') {
    return {
      roomId: input.roomId,
      roomNumber: input.roomNumber,
      discrepancyType: 'SKIP',
      severity: 'CRITICAL',
      foStatus: input.foStatus,
      hkReportedOccupancy: input.hkReportedOccupancy,
      pmsPersons,
      hkReportedPersons: input.hkReportedPersons,
      message: `Ecart SKIP chambre ${input.roomNumber}: etage signale VACANTE alors que PMS est OCCUPEE (${pmsPersons} pers.).`,
    };
  }

  if (
    input.foStatus === 'OCCUPIED' &&
    input.hkReportedOccupancy === 'OCCUPIED' &&
    input.hkReportedPersons !== null &&
    input.hkReportedPersons !== pmsPersons
  ) {
    return {
      roomId: input.roomId,
      roomNumber: input.roomNumber,
      discrepancyType: 'PERSONS',
      severity: 'WARNING',
      foStatus: input.foStatus,
      hkReportedOccupancy: input.hkReportedOccupancy,
      pmsPersons,
      hkReportedPersons: input.hkReportedPersons,
      message: `Ecart PERSONS chambre ${input.roomNumber}: etage signale ${input.hkReportedPersons} pers. contre ${pmsPersons} pers. au PMS.`,
    };
  }

  return null;
}

export type DeterministicRuleId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';

export interface DeterministicRuleSpec {
  readonly id: DeterministicRuleId;
  readonly code: string;
  readonly title: string;
  readonly errorCode: string;
  readonly enforcementLayer: 'SQL_TRIGGER' | 'DOMAIN_AND_API' | 'DOMAIN_AND_NIGHT_AUDIT';
}

/**
 * Registre canonique des 7 règles déterministes HELYS Core v1.1 (zéro heuristique, 100 % serveur).
 */
export const DETERMINISTIC_RULES: readonly DeterministicRuleSpec[] = [
  {
    id: 'R1',
    code: 'NO_POST_CASH_WITHOUT_DEPOSIT',
    title: 'Blocage extras automatique sur sejour especes sans acompte',
    errorCode: 'NO_POST_FLAG_ACTIVE',
    enforcementLayer: 'DOMAIN_AND_API',
  },
  {
    id: 'R2',
    code: 'RECEPTION_DISCOUNT_CAP_PIN',
    title: 'Plafond remise reception (0% par defaut) et validation PIN Gerant serveur',
    errorCode: 'MANAGER_PIN_REQUIRED',
    enforcementLayer: 'DOMAIN_AND_API',
  },
  {
    id: 'R3',
    code: 'BLIND_CASHIER_CLOSING',
    title: 'Cloture de caisse aveugle et alerte ecart de caisse Direction',
    errorCode: 'CASH_VARIANCE',
    enforcementLayer: 'DOMAIN_AND_API',
  },
  {
    id: 'R4',
    code: 'MANDATORY_PAYMENT_REFERENCE',
    title: 'Reference bancaire obligatoire sur reglements Cheque et Virement',
    errorCode: 'PAYMENT_REFERENCE_REQUIRED',
    enforcementLayer: 'DOMAIN_AND_API',
  },
  {
    id: 'R5',
    code: 'ZERO_BALANCE_CHECKOUT_GATE',
    title: 'Depart bloque tant que Fenetre 1 != 0 ou Fenetre 2 non Direct Bill',
    errorCode: 'CHECKOUT_BALANCE_NOT_ZERO',
    enforcementLayer: 'DOMAIN_AND_API',
  },
  {
    id: 'R6',
    code: 'IMMUTABLE_LEDGER_AND_CHAINING',
    title: 'Grand livre, factures et journal d audit immuables avec chainage SHA-256',
    errorCode: 'LEDGER_IMMUTABLE',
    enforcementLayer: 'SQL_TRIGGER',
  },
  {
    id: 'R7',
    code: 'PHYSICAL_HOUSEKEEPING_COUNTERCHECK',
    title: 'Contre-controle physique etages SLEEP / SKIP / PERSONS remonte au Night Audit',
    errorCode: 'ROOM_DISCREPANCY',
    enforcementLayer: 'DOMAIN_AND_NIGHT_AUDIT',
  },
] as const;

export function getDeterministicRule(id: DeterministicRuleId): DeterministicRuleSpec {
  const found = DETERMINISTIC_RULES.find((r) => r.id === id);
  if (!found) throw new Error(`UNKNOWN_RULE_ID: ${id}`);
  return found;
}
