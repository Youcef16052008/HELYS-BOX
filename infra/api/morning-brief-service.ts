import type { DatabaseSync } from 'node:sqlite';
import { computeOccupancyPct } from '../../core/dashboard/dashboard-math.ts';
import {
  DETERMINISTIC_RULES,
  getDeterministicRule,
} from '../../core/operations/discrepancies-and-rules.ts';
import type {
  DeterministicRuleId,
  RoomDiscrepancyResult,
} from '../../core/operations/discrepancies-and-rules.ts';
import { verifyLedgerChain } from '../ledger/ledger-helpers.ts';
import { verifyInvoiceChain } from '../ledger/invoice-query-service.ts';
import { verifyNightAuditChain } from '../night-audit/precheck-and-chain.ts';
import { listHousekeepingDiscrepancies } from '../operations/housekeeping-discrepancy-service.ts';
import { listOverdueCriticalComplaints } from '../operations/complaints-service.ts';

export type MorningBriefRuleStatus = 'OK' | 'WARNING' | 'CRITICAL';
export type MorningBriefAlertSeverity = 'WARNING' | 'CRITICAL';

/** Seuil metier R2 : au-dela, le plafond de remise reception est juge trop permissif. */
export const R2_MAX_DISCOUNT_PCT = 10;

export interface MorningBriefRule {
  readonly id: DeterministicRuleId;
  readonly code: string;
  readonly title: string;
  readonly errorCode: string;
  readonly enforcementLayer: string;
  readonly status: MorningBriefRuleStatus;
  readonly count: number;
  readonly message: string;
  readonly exposureMinor: number;
  readonly exposureDa: string;
  readonly exposureDaValue: number;
}

export interface MorningBriefDiscrepancy extends RoomDiscrepancyResult {
  readonly exposureMinor: number;
  readonly exposureDa: string;
  readonly exposureDaValue: number;
  readonly exposureBasis: 'NIGHTLY_RATE' | 'NONE';
}

export interface MorningBriefAlert {
  readonly code: string;
  readonly ruleId: DeterministicRuleId;
  readonly severity: MorningBriefAlertSeverity;
  readonly title: string;
  readonly message: string;
  readonly roomId: number | null;
  readonly roomNumber: string | null;
  readonly exposureMinor: number;
  readonly exposureDa: string;
  readonly exposureDaValue: number;
}

export interface MorningBriefResponse {
  readonly generatedAt: string;
  readonly businessDate: string;
  readonly property: {
    readonly id: number;
    readonly code: string;
    readonly name: string;
    readonly city: string;
    readonly currencyCode: string;
  };
  readonly kpi: {
    readonly occupancyPct: number;
    readonly sellableRooms: number;
    readonly occupiedRooms: number;
    readonly vacantCleanRooms: number;
    readonly vacantDirtyRooms: number;
    readonly oooRooms: number;
    readonly arrivals: {
      readonly expected: number;
      readonly checkedIn: number;
      readonly pending: number;
    };
    readonly departures: {
      readonly expected: number;
      readonly checkedOut: number;
      readonly pending: number;
      readonly unpaidCount: number;
      readonly unpaidMinor: number;
      readonly unpaidDa: string;
    };
    readonly dirtyRoomsCount: number;
    readonly blockingDirtyArrivals: ReadonlyArray<{
      readonly reservationId: number;
      readonly roomId: number;
      readonly roomNumber: string;
      readonly hkStatus: string;
    }>;
    readonly unpaidWindow1: {
      readonly count: number;
      readonly balanceMinor: number;
      readonly balanceDa: string;
    };
    readonly directBillWindow2: {
      readonly count: number;
      readonly balanceMinor: number;
      readonly balanceDa: string;
    };
    readonly openCashierSessions: number;
    readonly unresolvedTraces: number;
  };
  readonly rules: readonly MorningBriefRule[];
  readonly discrepancies: readonly MorningBriefDiscrepancy[];
  readonly alerts: readonly MorningBriefAlert[];
  readonly summary: {
    readonly rulesOk: number;
    readonly rulesWarning: number;
    readonly rulesCritical: number;
    readonly alertsCritical: number;
    readonly alertsWarning: number;
    readonly totalExposureMinor: number;
    readonly totalExposureDa: string;
  };
  readonly textSummary: string;
}

/**
 * Convertit des centimes (stockage SQLite, entier) en montant DZD lisible.
 * Aucune division flottante sur la valeur stockee : la partie entiere et les
 * centimes sont separes par arithmetique entiere pour eviter toute erreur d'unite.
 */
export function formatDaFromMinor(amountMinor: number): string {
  const safe = Math.trunc(Number(amountMinor) || 0);
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${negative ? '-' : ''}${grouped},${String(cents).padStart(2, '0')} DA`;
}

/** Valeur DZD numerique derivee des centimes (1200000 -> 12000). */
export function daValueFromMinor(amountMinor: number): number {
  return Math.trunc(Number(amountMinor) || 0) / 100;
}

interface RoomBriefRow {
  readonly id: number;
  readonly room_number: string;
  readonly room_type_id: number;
  readonly floor: string | null;
  readonly hk_status: string;
  readonly fo_status: string;
  readonly base_rate_minor: number;
  readonly active_block: string | null;
}

interface BalanceRow {
  readonly window_no: number;
  readonly reservation_id: number;
  readonly status: string;
  readonly bal: number;
}

function buildRule(
  id: DeterministicRuleId,
  status: MorningBriefRuleStatus,
  count: number,
  message: string,
  exposureMinor = 0
): MorningBriefRule {
  const spec = getDeterministicRule(id);
  return {
    id: spec.id,
    code: spec.code,
    title: spec.title,
    errorCode: spec.errorCode,
    enforcementLayer: spec.enforcementLayer,
    status,
    count,
    message,
    exposureMinor,
    exposureDa: formatDaFromMinor(exposureMinor),
    exposureDaValue: daValueFromMinor(exposureMinor),
  };
}

function queryProperty(
  db: DatabaseSync,
  propertyId: number
): { id: number; code: string; name: string; city: string; currencyCode: string; businessDate: string } {
  const row = db
    .prepare(
      `SELECT id, code, name, city, currency_code, current_business_date
       FROM properties WHERE id = ?`
    )
    .get(propertyId) as
    | {
        id: number;
        code: string;
        name: string;
        city: string;
        currency_code: string;
        current_business_date: string;
      }
    | undefined;

  if (row) {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      city: row.city,
      currencyCode: row.currency_code,
      businessDate: row.current_business_date,
    };
  }

  const state = db
    .prepare(`SELECT hotel_name, current_business_date FROM hotel_state WHERE id = 1`)
    .get() as { hotel_name: string; current_business_date: string };
  return {
    id: propertyId,
    code: 'PRIMARY',
    name: state.hotel_name,
    city: '',
    currencyCode: 'DZD',
    businessDate: state.current_business_date,
  };
}

export function buildMorningBrief(
  db: DatabaseSync,
  params: { readonly propertyId: number }
): MorningBriefResponse {
  const property = queryProperty(db, params.propertyId);
  const businessDate = property.businessDate;

  // 1. Etat physique des chambres
  const rooms = db
    .prepare(
      `SELECT r.id, r.room_number, r.room_type_id, r.floor, r.hk_status, r.fo_status,
              rt.base_rate_minor,
              (SELECT b.block_type
               FROM room_blocks_ooo b
               WHERE b.room_id = r.id AND ? BETWEEN b.start_date AND b.end_date
               ORDER BY CASE b.block_type WHEN 'OOO' THEN 1 ELSE 2 END
               LIMIT 1) AS active_block
       FROM rooms r
       JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.property_id = ? AND r.is_active = 1
       ORDER BY r.room_number ASC`
    )
    .all(businessDate, params.propertyId) as unknown as RoomBriefRow[];

  let occupiedRooms = 0;
  let vacantCleanRooms = 0;
  let vacantDirtyRooms = 0;
  let oooRooms = 0;
  let dirtyRoomsCount = 0;

  for (const room of rooms) {
    if (room.active_block === 'OOO') {
      oooRooms += 1;
      continue;
    }
    if (room.hk_status === 'DIRTY' || room.hk_status === 'PICKUP') dirtyRoomsCount += 1;
    if (room.fo_status === 'OCCUPIED') {
      occupiedRooms += 1;
    } else if (room.hk_status === 'CLEAN' || room.hk_status === 'INSPECTED') {
      vacantCleanRooms += 1;
    } else {
      vacantDirtyRooms += 1;
    }
  }

  const sellableRooms = Math.max(0, rooms.length - oooRooms);
  const occupancyPct = computeOccupancyPct(occupiedRooms, sellableRooms);

  // 2. Arrivees / departs du jour
  const arrivalsRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS checked_in,
         SUM(CASE WHEN status IN ('CONFIRMED', 'CHECKED_IN') THEN 1 ELSE 0 END) AS expected
       FROM reservations
       WHERE property_id = ? AND arrival_date = ?
         AND status NOT IN ('CANCELLED', 'NO_SHOW')`
    )
    .get(params.propertyId, businessDate) as { checked_in: number | null; expected: number | null };

  const arrivalsCheckedIn = arrivalsRow.checked_in ?? 0;
  const arrivalsExpected = arrivalsRow.expected ?? 0;

  const departuresRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'CHECKED_OUT' THEN 1 ELSE 0 END) AS checked_out,
         COUNT(*) AS expected
       FROM reservations
       WHERE property_id = ? AND departure_date = ?
         AND status IN ('CHECKED_IN', 'CHECKED_OUT')`
    )
    .get(params.propertyId, businessDate) as { checked_out: number | null; expected: number };

  const departuresCheckedOut = departuresRow.checked_out ?? 0;
  const departuresExpected = departuresRow.expected ?? 0;

  // 3. Soldes par fenetre : F1 client / F2 societe (regle metier conservee)
  const balanceRows = db
    .prepare(
      `SELECT fw.window_no, r.id AS reservation_id, r.status,
              COALESCE(SUM(le.amount_minor), 0) AS bal
       FROM folio_windows fw
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       LEFT JOIN ledger_entries le ON le.folio_window_id = fw.id
       WHERE r.property_id = ?
         AND r.status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT')
       GROUP BY fw.id`
    )
    .all(params.propertyId) as unknown as BalanceRow[];

  let unpaidWindow1Count = 0;
  let unpaidWindow1Minor = 0;
  let directBillWindow2Count = 0;
  let directBillWindow2Minor = 0;
  let checkedOutUnpaidCount = 0;
  let checkedOutUnpaidMinor = 0;
  const unpaidByReservation = new Map<number, number>();

  for (const row of balanceRows) {
    if (row.bal <= 0) continue;
    if (row.status === 'CHECKED_OUT') {
      checkedOutUnpaidCount += 1;
      checkedOutUnpaidMinor += row.bal;
    }
    if (row.window_no === 2) {
      directBillWindow2Count += 1;
      directBillWindow2Minor += row.bal;
    } else {
      unpaidWindow1Count += 1;
      unpaidWindow1Minor += row.bal;
      unpaidByReservation.set(row.reservation_id, (unpaidByReservation.get(row.reservation_id) ?? 0) + row.bal);
    }
  }

  // 4. Arrivees du jour bloquees par une chambre sale
  const blockingRows = db
    .prepare(
      `SELECT r.id AS reservation_id, r.room_id, rm.room_number, rm.hk_status
       FROM reservations r
       JOIN rooms rm ON rm.id = r.room_id
       WHERE r.property_id = ?
         AND r.arrival_date = ?
         AND r.status = 'CONFIRMED'
         AND rm.is_active = 1
         AND rm.hk_status IN ('DIRTY', 'PICKUP')
       ORDER BY rm.room_number ASC`
    )
    .all(params.propertyId, businessDate) as Array<{
    reservation_id: number;
    room_id: number;
    room_number: string;
    hk_status: string;
  }>;

  // 5. Caisse, traces, ecarts physiques et frequence nuit
  const cashierRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM cashier_sessions
       WHERE property_id = ? AND status = 'OPEN'`
    )
    .get(params.propertyId) as { cnt: number };

  const tracesRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM traces_alerts ta
       JOIN reservations r ON r.id = ta.reservation_id
       WHERE r.property_id = ?
         AND ta.resolved_at IS NULL
         AND (ta.target_date IS NULL OR ta.target_date <= ?)`
    )
    .get(params.propertyId, businessDate) as { cnt: number };

  // 6. Exposition financiere par chambre (tarif nuit en centimes)
  const rateRows = db
    .prepare(
      `SELECT r.id AS room_id, rt.base_rate_minor,
              (SELECT rn.rate_minor
               FROM reservation_nights rn
               WHERE rn.room_id = r.id
                 AND rn.stay_date = ?
                 AND rn.status IN ('RESERVED', 'IN_HOUSE')
               ORDER BY CASE rn.status WHEN 'IN_HOUSE' THEN 0 ELSE 1 END, rn.id DESC
               LIMIT 1) AS night_rate_minor
       FROM rooms r
       JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.property_id = ?`
    )
    .all(businessDate, params.propertyId) as Array<{
    room_id: number;
    base_rate_minor: number;
    night_rate_minor: number | null;
  }>;

  const roomExposureMinor = new Map<number, number>();
  for (const row of rateRows) {
    roomExposureMinor.set(row.room_id, row.night_rate_minor ?? row.base_rate_minor ?? 0);
  }

  const discrepancies: MorningBriefDiscrepancy[] = listHousekeepingDiscrepancies(
    db,
    params.propertyId
  ).map((found) => {
    const basis: 'NIGHTLY_RATE' | 'NONE' = found.discrepancyType === 'PERSONS' ? 'NONE' : 'NIGHTLY_RATE';
    const exposureMinor = basis === 'NONE' ? 0 : (roomExposureMinor.get(found.roomId) ?? 0);
    return {
      ...found,
      exposureMinor,
      exposureDa: formatDaFromMinor(exposureMinor),
      exposureDaValue: daValueFromMinor(exposureMinor),
      exposureBasis: basis,
    };
  });

  const sleepCount = discrepancies.filter((d) => d.discrepancyType === 'SLEEP').length;
  const skipCount = discrepancies.filter((d) => d.discrepancyType === 'SKIP').length;
  const personsCount = discrepancies.filter((d) => d.discrepancyType === 'PERSONS').length;
  const roomDiscrepancyExposureMinor = discrepancies.reduce((sum, d) => sum + d.exposureMinor, 0);

  // 7. Evaluation des 7 regles deterministes sur la base SQLite reelle
  const rules: MorningBriefRule[] = [];

  const r1Row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM reservations
       WHERE property_id = ? AND status = 'CHECKED_IN'
         AND payment_method = 'CASH' AND no_post_flag = 1`
    )
    .get(params.propertyId) as { cnt: number };
  rules.push(
    buildRule(
      'R1',
      r1Row.cnt > 0 ? 'WARNING' : 'OK',
      r1Row.cnt,
      r1Row.cnt > 0
        ? `${r1Row.cnt} sejour(s) especes sans acompte : extras bloques par le serveur.`
        : 'Aucun sejour especes sans acompte bloque en cours.'
    )
  );

  const policy = db
    .prepare(
      `SELECT reception_max_discount_pct, blind_cashier_closing, manager_pin_hash
       FROM hotel_security_policy WHERE property_id = ? ORDER BY id LIMIT 1`
    )
    .get(params.propertyId) as
    | {
        reception_max_discount_pct: number;
        blind_cashier_closing: number;
        manager_pin_hash: string | null;
      }
    | undefined;
  const discountCap = policy?.reception_max_discount_pct ?? 0;
  const blindClosingEnabled = policy?.blind_cashier_closing === 1;
  const managerPinConfigured =
    typeof policy?.manager_pin_hash === 'string' && policy.manager_pin_hash.trim().length > 0;
  // Un plafond de 0 a 10 % avec PIN actif et cloture aveugle active reste conforme.
  const discountCapExceeded = discountCap > R2_MAX_DISCOUNT_PCT;

  let r2Status: MorningBriefRuleStatus = 'OK';
  let r2Message: string;
  if (!policy) {
    r2Status = 'CRITICAL';
    r2Message = 'Politique de securite introuvable pour cet etablissement.';
  } else if (!blindClosingEnabled) {
    r2Status = 'CRITICAL';
    r2Message = 'Cloture de caisse aveugle desactivee : R3 ne peut plus produire d ecart fiable.';
  } else if (!managerPinConfigured) {
    r2Status = 'CRITICAL';
    r2Message = 'Aucun PIN Gerant configure : les derogations de remise ne sont pas verifiables.';
  } else if (discountCapExceeded) {
    r2Status = 'WARNING';
    r2Message = `Plafond remise reception trop permissif : ${discountCap}% (seuil 10%).`;
  } else {
    r2Message = `Plafond remise reception ${discountCap}% (seuil 10%), PIN Gerant actif, cloture aveugle active.`;
  }
  rules.push(buildRule('R2', r2Status, discountCap, r2Message));

  const r3Row = db
    .prepare(
      `SELECT COUNT(*) AS cnt,
              COALESCE(SUM(ABS(actual_drop_minor - expected_drop_minor)), 0) AS variance_minor
       FROM cashier_sessions
       WHERE property_id = ? AND business_date = ?
         AND status IN ('CLOSED', 'AUTO_CLOSED')
         AND actual_drop_minor IS NOT NULL
         AND actual_drop_minor != expected_drop_minor`
    )
    .get(params.propertyId, businessDate) as { cnt: number; variance_minor: number };
  const r3Exposure = Math.abs(r3Row.variance_minor ?? 0);
  rules.push(
    buildRule(
      'R3',
      r3Row.cnt > 0 ? 'CRITICAL' : 'OK',
      r3Row.cnt,
      r3Row.cnt > 0
        ? `${r3Row.cnt} cloture(s) de caisse avec ecart pour ${r3Row.variance_minor} centimes.`
        : `${cashierRow.cnt} session(s) de caisse ouverte(s), cloture aveugle active.`,
      r3Exposure
    )
  );

  const r4Row = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE r.property_id = ?
         AND tc.code IN ('CHEQUE', 'BANK_TRANSFER')
         AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
         AND (le.reference IS NULL OR TRIM(le.reference) = '')`
    )
    .get(params.propertyId) as { cnt: number };
  rules.push(
    buildRule(
      'R4',
      r4Row.cnt > 0 ? 'CRITICAL' : 'OK',
      r4Row.cnt,
      r4Row.cnt > 0
        ? `${r4Row.cnt} reglement(s) cheque/virement sans reference bancaire.`
        : 'Tous les reglements cheque/virement portent une reference bancaire.'
    )
  );

  rules.push(
    buildRule(
      'R5',
      checkedOutUnpaidCount > 0 ? 'CRITICAL' : 'OK',
      checkedOutUnpaidCount,
      checkedOutUnpaidCount > 0
        ? `${checkedOutUnpaidCount} depart(s) avec solde non nul (F1 ou F2 non Direct Bill).`
        : 'Aucun depart avec solde non nul : porte de check-out respectee.',
      checkedOutUnpaidMinor
    )
  );

  const ledgerChain = verifyLedgerChain(db, params.propertyId);
  const invoiceChain = verifyInvoiceChain(db, params.propertyId);
  const auditChain = verifyNightAuditChain(db, params.propertyId);
  const chainOk = ledgerChain.valid && invoiceChain.valid && auditChain.valid;
  rules.push(
    buildRule(
      'R6',
      chainOk ? 'OK' : 'CRITICAL',
      ledgerChain.checkedCount + invoiceChain.checkedCount + auditChain.checkedRunsCount,
      chainOk
        ? `Chaines SHA-256 valides : ${ledgerChain.checkedCount} ecriture(s), ${invoiceChain.checkedCount} facture(s), ${auditChain.checkedRunsCount} night audit(s).`
        : `Rupture de chaine detectee : ${ledgerChain.error ?? invoiceChain.error ?? auditChain.error ?? 'inconnue'}.`
    )
  );

  rules.push(
    buildRule(
      'R7',
      sleepCount + skipCount > 0 ? 'CRITICAL' : personsCount > 0 ? 'WARNING' : 'OK',
      discrepancies.length,
      discrepancies.length > 0
        ? `${sleepCount} SLEEP, ${skipCount} SKIP, ${personsCount} PERSONS constat(s) physique(s).`
        : 'Aucun ecart entre le PMS et le contre-controle physique des etages.',
      roomDiscrepancyExposureMinor
    )
  );

  // 8. Alertes actionnables (ecarts physiques + regles critiques)
  const alerts: MorningBriefAlert[] = discrepancies.map((d) => ({
    code: d.discrepancyType,
    ruleId: 'R7',
    severity: d.severity,
    title:
      d.discrepancyType === 'SLEEP'
        ? `SLEEP chambre ${d.roomNumber}`
        : d.discrepancyType === 'SKIP'
          ? `SKIP chambre ${d.roomNumber}`
          : `PERSONS chambre ${d.roomNumber}`,
    message: d.message,
    roomId: d.roomId,
    roomNumber: d.roomNumber,
    exposureMinor: d.exposureMinor,
    exposureDa: d.exposureDa,
    exposureDaValue: d.exposureDaValue,
  }));

  for (const rule of rules) {
    if (rule.id === 'R7' || rule.status !== 'CRITICAL') continue;
    alerts.push({
      code: rule.errorCode,
      ruleId: rule.id,
      severity: 'CRITICAL',
      title: `${rule.id} ${rule.code}`,
      message: rule.message,
      roomId: null,
      roomNumber: null,
      exposureMinor: rule.exposureMinor,
      exposureDa: rule.exposureDa,
      exposureDaValue: rule.exposureDaValue,
    });
  }

  const alertsCritical = alerts.filter((a) => a.severity === 'CRITICAL').length;
  const alertsWarning = alerts.filter((a) => a.severity === 'WARNING').length;
  const totalExposureMinor = alerts.reduce((sum, a) => sum + a.exposureMinor, 0);

  const rulesOk = rules.filter((r) => r.status === 'OK').length;
  const rulesWarning = rules.filter((r) => r.status === 'WARNING').length;
  const rulesCritical = rules.filter((r) => r.status === 'CRITICAL').length;

  const unpaidDepartureCount = [...unpaidByReservation.keys()].filter((reservationId) => {
    const row = db
      .prepare(`SELECT departure_date FROM reservations WHERE id = ?`)
      .get(reservationId) as { departure_date: string } | undefined;
    return row?.departure_date === businessDate;
  }).length;

  const overdueComplaints = listOverdueCriticalComplaints(db, property.id);
  for (const c of overdueComplaints) {
    alerts.push({
      code: 'CRITICAL_COMPLAINT_OVERDUE',
      ruleId: 'R7',
      severity: 'CRITICAL',
      title: `Réclamation critique ${c.complaintNo} (> 4h)`,
      message: `Client ${c.guestName} — ouverte depuis ${c.hoursOpen}h sans résolution.`,
      roomId: c.roomId,
      roomNumber: null,
      exposureMinor: 0,
      exposureDa: '0,00 DA',
      exposureDaValue: 0,
    });
  }

  const textSummary = [
    `BRIEF MATINAL - ${property.name} (${businessDate})`,
    `Occupation : ${occupancyPct}% (${occupiedRooms}/${sellableRooms} ch. vendables, ${dirtyRoomsCount} a preparer)`,
    `Arrivees : ${arrivalsExpected} prevues, ${arrivalsCheckedIn} enregistrees - Departs : ${departuresExpected} prevus, ${departuresCheckedOut} effectues`,
    `Impayes F1 client : ${formatDaFromMinor(unpaidWindow1Minor)} (${unpaidWindow1Count}) - Direct Bill F2 societe : ${formatDaFromMinor(directBillWindow2Minor)} (${directBillWindow2Count})`,
    `Regles R1-R7 : ${rulesOk} OK, ${rulesWarning} WARNING, ${rulesCritical} CRITICAL - Ecarts etages : ${discrepancies.length}`,
  ].join('\n');

  return {
    generatedAt: new Date().toISOString(),
    businessDate,
    property: {
      id: property.id,
      code: property.code,
      name: property.name,
      city: property.city,
      currencyCode: property.currencyCode,
    },
    kpi: {
      occupancyPct,
      sellableRooms,
      occupiedRooms,
      vacantCleanRooms,
      vacantDirtyRooms,
      oooRooms,
      arrivals: {
        expected: arrivalsExpected,
        checkedIn: arrivalsCheckedIn,
        pending: Math.max(0, arrivalsExpected - arrivalsCheckedIn),
      },
      departures: {
        expected: departuresExpected,
        checkedOut: departuresCheckedOut,
        pending: Math.max(0, departuresExpected - departuresCheckedOut),
        unpaidCount: unpaidDepartureCount,
        unpaidMinor: unpaidWindow1Minor,
        unpaidDa: formatDaFromMinor(unpaidWindow1Minor),
      },
      dirtyRoomsCount,
      blockingDirtyArrivals: blockingRows.map((row) => ({
        reservationId: row.reservation_id,
        roomId: row.room_id,
        roomNumber: row.room_number,
        hkStatus: row.hk_status,
      })),
      unpaidWindow1: {
        count: unpaidWindow1Count,
        balanceMinor: unpaidWindow1Minor,
        balanceDa: formatDaFromMinor(unpaidWindow1Minor),
      },
      directBillWindow2: {
        count: directBillWindow2Count,
        balanceMinor: directBillWindow2Minor,
        balanceDa: formatDaFromMinor(directBillWindow2Minor),
      },
      openCashierSessions: cashierRow.cnt,
      unresolvedTraces: tracesRow.cnt,
    },
    rules,
    discrepancies,
    alerts,
    summary: {
      rulesOk,
      rulesWarning,
      rulesCritical,
      alertsCritical,
      alertsWarning,
      totalExposureMinor,
      totalExposureDa: formatDaFromMinor(totalExposureMinor),
    },
    textSummary,
  };
}

/** Expose le registre pour verrouiller l'ordre R1..R7 cote API. */
export const MORNING_BRIEF_RULE_ORDER: readonly DeterministicRuleId[] = DETERMINISTIC_RULES.map(
  (rule) => rule.id
);
