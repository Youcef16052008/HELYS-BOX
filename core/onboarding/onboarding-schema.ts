import {
  DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
  isRealIsoDate,
  resolveTouristTaxRateForStayDate,
  type TouristTaxRateSource,
} from '../fiscal/dz-fiscal.ts';

export type StructureMode = 'SINGLE' | 'MULTI';

export type PropertyTypeCode =
  | 'URBAN_BUSINESS'
  | 'RESORT'
  | 'BOUTIQUE'
  | 'APARTHOTEL'
  | 'RESIDENCE';

export type AllowedHotelService = 'breakfast' | 'restaurant' | 'conference' | 'laundry';

export const ALLOWED_PROPERTY_TYPES: ReadonlySet<PropertyTypeCode> = new Set([
  'URBAN_BUSINESS',
  'RESORT',
  'BOUTIQUE',
  'APARTHOTEL',
  'RESIDENCE',
]);

// Périmètre strictement hors bar
export const ALLOWED_HOTEL_SERVICES: ReadonlySet<AllowedHotelService> = new Set([
  'breakfast',
  'restaurant',
  'conference',
  'laundry',
]);

// Taxe de séjour algérienne par personne/nuit en centimes (DZD * 100).
// 0★ est laissé à 0 uniquement comme valeur par défaut non opposable : l'onboarding
// exige une configuration explicite pour un établissement non classé (voir
// resolveOnboardingTouristTax). Le barème daté et le statut PROPOSED/IN_FORCE
// sont dans core/fiscal/dz-fiscal.ts (DZ_TOURIST_TAX_RATE_TABLE).
export const TOURIST_TAX_BY_STARS_MINOR: Readonly<Record<number, number>> = {
  0: 0,
  1: 10_000,
  2: 20_000,
  3: 30_000,
  4: 50_000,
  5: 60_000,
};

export const ALGERIA_WILAYAS: readonly string[] = [
  '01 - Adrar', '02 - Chlef', '03 - Laghouat', '04 - Oum El Bouaghi', '05 - Batna',
  '06 - Béjaïa', '07 - Biskra', '08 - Béchar', '09 - Blida', '10 - Bouira',
  '11 - Tamanrasset', '12 - Tébessa', '13 - Tlemcen', '14 - Tiaret', '15 - Tizi Ouzou',
  '16 - Alger', '17 - Djelfa', '18 - Jijel', '19 - Sétif', '20 - Saïda',
  '21 - Skikda', '22 - Sidi Bel Abbès', '23 - Annaba', '24 - Guelma', '25 - Constantine',
  '26 - Médéa', '27 - Mostaganem', '28 - M\'Sila', '29 - Mascara', '30 - Ouargla',
  '31 - Oran', '32 - El Bayadh', '33 - Illizi', '34 - Bordj Bou Arréridj', '35 - Boumerdès',
  '36 - El Tarf', '37 - Tindouf', '38 - Tissemsilt', '39 - El Oued', '40 - Khenchela',
  '41 - Souk Ahras', '42 - Tipaza', '43 - Mila', '44 - Aïn Defla', '45 - Naâma',
  '46 - Aïn Témouchent', '47 - Ghardaïa', '48 - Relizane', '49 - Timimoun', '50 - Bordj Badji Mokhtar',
  '51 - Ouled Djellal', '52 - Béni Abbès', '53 - In Salah', '54 - In Guezzam', '55 - Touggourt',
  '56 - Djanet', '57 - El M\'Ghair', '58 - El Meniaa',
];

export interface OnboardingRoomTypeInput {
  readonly code: string;
  readonly name: string;
  readonly maxAdults: number;
  readonly maxChildren: number;
  readonly baseRateMinor: number;
}

export interface OnboardingFloorBatchInput {
  readonly floor: string;
  readonly startNumber: number;
  readonly endNumber: number;
  readonly roomTypeCode: string;
}

export interface OnboardingPropertyInput {
  readonly code?: string;
  readonly name: string;
  readonly propertyType: PropertyTypeCode;
  readonly starRating: number;
  readonly wilaya: string;
  readonly city: string;
  readonly address: string;
  readonly phone: string;
  readonly email: string;
  readonly nif: string;
  readonly nis: string;
  readonly rc: string;
  readonly ai: string;
  readonly currencyCode: string;
  readonly vatAccommodationBps: number;
  readonly vatFbBps: number;
  readonly touristTaxMinor: number;
  /**
   * Origine du taux : LEGAL_RATE (barème applicable) ou configuration hoteliere
   * explicite (valeur forcée, y compris 0 pour un etablissement non classe).
   */
  readonly touristTaxSource?: TouristTaxRateSource | null;
  /** Date de depart d'applicabilite du taux (YYYY-MM-DD), exposee pour l'audit. */
  readonly touristTaxEffectiveFrom?: string | null;
  /** Reference d'approbation obligatoire pour un 0 etoile soumis a un taux > 0. */
  readonly touristTaxApprovalReference?: string | null;
  readonly checkinTime: string;
  readonly checkoutTime: string;
  readonly nightAuditHour: string;
  readonly noPostCashWithoutDeposit: boolean;
  readonly enabledServices: readonly AllowedHotelService[];
  readonly roomTypes: readonly OnboardingRoomTypeInput[];
  readonly floors: readonly OnboardingFloorBatchInput[];
}

export interface OnboardingCompletePayload {
  readonly organizationName: string;
  readonly mode: StructureMode;
  readonly businessDate?: string;
  readonly properties: readonly OnboardingPropertyInput[];
}

export interface GeneratedRoomDescriptor {
  readonly roomNumber: string;
  readonly floor: string;
  readonly roomTypeCode: string;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const _DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanStr(v: unknown, maxLen = 160): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function cleanInt(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

export function getDefaultTouristTaxMinor(starRating: number): number {
  const clamped = Math.max(0, Math.min(5, Math.round(starRating)));
  // 0★ n'a pas de taux par défaut opposable : l'onboarding doit fournir un taux explicite.
  if (clamped === 0) return 0;
  return TOURIST_TAX_BY_STARS_MINOR[clamped] ?? 0;
}

export interface ResolvedOnboardingTouristTax {
  readonly minor: number;
  readonly source: TouristTaxRateSource;
  readonly effectiveFrom: string;
  readonly approvalReference: string | null;
}

/**
 * Résout le taux de taxe de séjour à l'onboarding, avec une date de référence explicite.
 *
 * - 1★-5★ : barème LEGAL_RATE par défaut (dated, effectiveFrom 2025-01-01), ou valeur
 *           hoteliere explicite (HOTEL_CONFIGURATION / *_APPROVED) si `explicitMinor` est fourni.
 * - 0★    : `explicitMinor` est OBLIGATOIRE. 0 = non soumis (configuration hoteliere).
 *           Un taux > 0 exige une reference d'approbation et une date de depart coherente
 *           avec la date de sejour (aucune application automatique du taux propose 2027).
 */
export function resolveOnboardingTouristTax(params: {
  readonly starRating: number;
  readonly businessDate?: string | null;
  readonly explicitMinor?: number | null;
  readonly approvalReference?: string | null;
  readonly effectiveFrom?: string | null;
}): ResolvedOnboardingTouristTax {
  const star = Math.round(Number(params.starRating));
  if (!Number.isInteger(star) || star < 0 || star > 5) {
    throw new Error(`INVALID_STAR_RATING: classement etoiles invalide (${String(params.starRating)}).`);
  }
  const businessDate = params.businessDate?.trim() || null;
  if (businessDate && !isRealIsoDate(businessDate)) {
    throw new Error(`INVALID_BUSINESS_DATE: date comptable invalide (${businessDate}).`);
  }
  const effectiveFromInput = params.effectiveFrom?.trim() || null;
  if (effectiveFromInput && !isRealIsoDate(effectiveFromInput)) {
    throw new Error(`INVALID_TOURIST_TAX_EFFECTIVE_DATE: date invalide (${effectiveFromInput}).`);
  }
  const approvalReference = params.approvalReference?.trim() || null;

  if (star === 0) {
    if (params.explicitMinor === undefined || params.explicitMinor === null) {
      throw new Error(
        'UNCLASSIFIED_TOURIST_TAX_REQUIRES_EXPLICIT_CONFIGURATION: etablissement 0 etoile non classe, ' +
          'le taux de taxe de sejour doit etre configure explicitement (0 = non soumis, ou taux approuve avec reference).'
      );
    }
    if (!Number.isInteger(params.explicitMinor) || params.explicitMinor < 0) {
      throw new Error(`INVALID_TOURIST_TAX: taxe de sejour negative ou non entiere (${String(params.explicitMinor)}).`);
    }
    if (params.explicitMinor === 0) {
      return {
        minor: 0,
        source: 'HOTEL_CONFIGURATION',
        effectiveFrom: effectiveFromInput ?? businessDate ?? '2025-01-01',
        approvalReference: null,
      };
    }
    if (!approvalReference) {
      throw new Error(
        'TOURIST_TAX_APPROVAL_REQUIRED: un 0 etoile soumis a un taux > 0 doit fournir une reference d approbation hoteliere.'
      );
    }
    const effectiveFrom = effectiveFromInput ?? businessDate;
    if (!effectiveFrom) {
      throw new Error(
        'TOURIST_TAX_EFFECTIVE_DATE_REQUIRED: fournir touristTaxEffectiveFrom ou businessDate pour un 0 etoile soumis.'
      );
    }
    if (businessDate && effectiveFrom > businessDate) {
      throw new Error(
        `TOURIST_TAX_EFFECTIVE_DATE_AFTER_STAY: la date de depart du taux (${effectiveFrom}) est apres la date de sejour (${businessDate}).`
      );
    }
    return {
      minor: params.explicitMinor,
      source: 'HOTEL_CONFIGURATION_APPROVED',
      effectiveFrom,
      approvalReference,
    };
  }

  if (params.explicitMinor === undefined || params.explicitMinor === null) {
    const resolved = resolveTouristTaxRateForStayDate({
      stars: star,
      businessDate: businessDate ?? DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
    });
    if (resolved.ok) {
      return {
        minor: resolved.rateMinorPerAdultNight,
        source: 'LEGAL_RATE',
        effectiveFrom: resolved.effectiveFrom,
        approvalReference: null,
      };
    }
    return {
      minor: getDefaultTouristTaxMinor(star),
      source: 'LEGAL_RATE',
      effectiveFrom: DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
      approvalReference: null,
    };
  }

  if (!Number.isInteger(params.explicitMinor) || params.explicitMinor < 0) {
    throw new Error(`INVALID_TOURIST_TAX: taxe de sejour negative ou non entiere (${String(params.explicitMinor)}).`);
  }
  if (params.explicitMinor === 0) {
    return {
      minor: 0,
      source: 'HOTEL_CONFIGURATION',
      effectiveFrom: effectiveFromInput ?? businessDate ?? DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
      approvalReference: null,
    };
  }
  const effectiveFrom = effectiveFromInput ?? businessDate ?? DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM;
  if (businessDate && effectiveFrom > businessDate) {
    throw new Error(
      `TOURIST_TAX_EFFECTIVE_DATE_AFTER_STAY: la date de depart du taux (${effectiveFrom}) est apres la date de sejour (${businessDate}).`
    );
  }
  return {
    minor: params.explicitMinor,
    source: approvalReference ? 'HOTEL_CONFIGURATION_APPROVED' : 'HOTEL_CONFIGURATION',
    effectiveFrom,
    approvalReference,
  };
}

export function expandFloorBatches(
  floors: readonly OnboardingFloorBatchInput[],
  validRoomTypeCodes?: ReadonlySet<string>
): GeneratedRoomDescriptor[] {
  const generated: GeneratedRoomDescriptor[] = [];
  const seen = new Set<string>();

  for (const batch of floors) {
    const floor = cleanStr(batch.floor, 20) || '1';
    const start = Math.trunc(Number(batch.startNumber));
    const end = Math.trunc(Number(batch.endNumber));
    const roomTypeCode = cleanStr(batch.roomTypeCode, 16).toUpperCase();

    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end < start) {
      throw new Error(`INVALID_FLOOR_RANGE: plage de chambres invalide a l'etage ${floor}.`);
    }
    if (end - start + 1 > 200) {
      throw new Error(`INVALID_FLOOR_RANGE: maximum 200 chambres par lot d'etage (${floor}).`);
    }
    if (!roomTypeCode || (validRoomTypeCodes && !validRoomTypeCodes.has(roomTypeCode))) {
      throw new Error(`INVALID_ROOM_TYPE: categorie de chambre inconnue (${roomTypeCode}) sur etage ${floor}.`);
    }

    for (let num = start; num <= end; num += 1) {
      const roomNumber = String(num);
      if (seen.has(roomNumber)) {
        throw new Error(`DUPLICATE_ROOM_NUMBER: numero de chambre en doublon (${roomNumber}).`);
      }
      seen.add(roomNumber);
      generated.push({ roomNumber, floor, roomTypeCode });
    }
  }

  if (generated.length === 0) {
    throw new Error('NO_ROOMS_DEFINED: au moins une chambre physique doit etre generee.');
  }

  return generated;
}

export function validatePropertyInput(
  raw: unknown,
  index: number,
  params: { readonly businessDate?: string | null } = {}
): OnboardingPropertyInput {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`INVALID_PROPERTY: etablissement #${index + 1} invalide.`);
  }
  const obj = raw as Record<string, unknown>;
  const name = cleanStr(obj.name, 140);
  if (name.length < 2) {
    throw new Error(`INVALID_PROPERTY_NAME: nom commercial requis pour l'etablissement #${index + 1}.`);
  }

  const propertyTypeRaw = cleanStr(obj.propertyType, 32).toUpperCase() as PropertyTypeCode;
  const propertyType: PropertyTypeCode = ALLOWED_PROPERTY_TYPES.has(propertyTypeRaw)
    ? propertyTypeRaw
    : 'URBAN_BUSINESS';

  const starRating = cleanInt(obj.starRating, 4);
  if (starRating < 0 || starRating > 5) {
    throw new Error(`INVALID_STAR_RATING: classement etoiles doit etre entre 0 et 5.`);
  }

  const wilaya = cleanStr(obj.wilaya, 64) || '16 - Alger';
  const city = cleanStr(obj.city, 80) || wilaya.replace(/^\d+\s*-\s*/, '');
  const address = cleanStr(obj.address, 220);
  const phone = cleanStr(obj.phone, 40);
  const email = cleanStr(obj.email, 120);
  const nif = cleanStr(obj.nif, 40);
  const nis = cleanStr(obj.nis, 40);
  const rc = cleanStr(obj.rc, 40);
  const ai = cleanStr(obj.ai, 40);
  const currencyCode = cleanStr(obj.currencyCode, 8).toUpperCase() || 'DZD';

  const vatAccommodationBps = cleanInt(obj.vatAccommodationBps, 900);
  const vatFbBps = cleanInt(obj.vatFbBps, 1900);
  if (vatAccommodationBps < 0 || vatAccommodationBps > 5000 || vatFbBps < 0 || vatFbBps > 5000) {
    throw new Error('INVALID_VAT: taux TVA hors bornes autorisees.');
  }

  const touristTaxConfig = resolveOnboardingTouristTax({
    starRating,
    businessDate: params.businessDate ?? null,
    explicitMinor:
      obj.touristTaxMinor === undefined ? undefined : cleanInt(obj.touristTaxMinor, Number.NaN),
    approvalReference: cleanStr(obj.touristTaxApprovalReference, 120) || null,
    effectiveFrom: cleanStr(obj.touristTaxEffectiveFrom, 16) || null,
  });
  const touristTaxMinor = touristTaxConfig.minor;

  const checkinTime = cleanStr(obj.checkinTime, 8) || '14:00';
  const checkoutTime = cleanStr(obj.checkoutTime, 8) || '12:00';
  const nightAuditHour = cleanStr(obj.nightAuditHour, 8) || '02:00';
  if (!TIME_RE.test(checkinTime) || !TIME_RE.test(checkoutTime) || !TIME_RE.test(nightAuditHour)) {
    throw new Error('INVALID_TIME_FORMAT: horaires attendus au format HH:MM.');
  }

  const rawServices = Array.isArray(obj.enabledServices) ? obj.enabledServices : ['breakfast', 'restaurant'];
  const enabledServices: AllowedHotelService[] = [];
  for (const s of rawServices) {
    const key = cleanStr(s, 32).toLowerCase();
    if (!ALLOWED_HOTEL_SERVICES.has(key as AllowedHotelService)) {
      throw new Error(`INVALID_SERVICE: service non autorise (${key}).`);
    }
    if (!enabledServices.includes(key as AllowedHotelService)) {
      enabledServices.push(key as AllowedHotelService);
    }
  }

  const rawRoomTypes = Array.isArray(obj.roomTypes) ? obj.roomTypes : [];
  if (rawRoomTypes.length === 0) {
    throw new Error(`NO_ROOM_TYPES: au moins une categorie de chambre est requise (${name}).`);
  }

  const seenTypeCodes = new Set<string>();
  const roomTypes: OnboardingRoomTypeInput[] = rawRoomTypes.map((rtRaw, rtIdx) => {
    const rt = (rtRaw ?? {}) as Record<string, unknown>;
    const code = cleanStr(rt.code, 16).toUpperCase();
    const rtName = cleanStr(rt.name, 90);
    const maxAdults = Math.max(1, Math.min(10, cleanInt(rt.maxAdults, 2)));
    const maxChildren = Math.max(0, Math.min(8, cleanInt(rt.maxChildren, 1)));
    const baseRateMinor = cleanInt(rt.baseRateMinor, 0);
    if (!code || !rtName) {
      throw new Error(`INVALID_ROOM_TYPE: code et nom obligatoires pour categorie #${rtIdx + 1}.`);
    }
    if (baseRateMinor < 0) {
      throw new Error(`INVALID_BASE_RATE: tarif de base invalide pour ${code}.`);
    }
    if (seenTypeCodes.has(code)) {
      throw new Error(`DUPLICATE_ROOM_TYPE: code categorie en doublon (${code}).`);
    }
    seenTypeCodes.add(code);
    return { code, name: rtName, maxAdults, maxChildren, baseRateMinor };
  });

  const rawFloors = Array.isArray(obj.floors) ? obj.floors : [];
  const floors: OnboardingFloorBatchInput[] = rawFloors.map((fRaw) => {
    const f = (fRaw ?? {}) as Record<string, unknown>;
    return {
      floor: cleanStr(f.floor, 20) || '1',
      startNumber: cleanInt(f.startNumber, 0),
      endNumber: cleanInt(f.endNumber, 0),
      roomTypeCode: cleanStr(f.roomTypeCode, 16).toUpperCase(),
    };
  });

  // Valide immédiatement les lots d'étages et doublons de chambres
  expandFloorBatches(floors, seenTypeCodes);

  return {
    code: cleanStr(obj.code, 24).toUpperCase() || undefined,
    name,
    propertyType,
    starRating,
    wilaya,
    city,
    address,
    phone,
    email,
    nif,
    nis,
    rc,
    ai,
    currencyCode,
    vatAccommodationBps,
    vatFbBps,
    touristTaxMinor,
    touristTaxSource: touristTaxConfig.source,
    touristTaxEffectiveFrom: touristTaxConfig.effectiveFrom,
    touristTaxApprovalReference: touristTaxConfig.approvalReference,
    checkinTime,
    checkoutTime,
    nightAuditHour,
    noPostCashWithoutDeposit: obj.noPostCashWithoutDeposit !== false,
    enabledServices,
    roomTypes,
    floors,
  };
}

export function validateOnboardingPayload(raw: unknown): OnboardingCompletePayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('INVALID_PAYLOAD: donnees onboarding requises.');
  }
  const obj = raw as Record<string, unknown>;
  const mode: StructureMode = obj.mode === 'MULTI' ? 'MULTI' : 'SINGLE';
  const organizationName = cleanStr(obj.organizationName, 140);
  if (organizationName.length < 2) {
    throw new Error('INVALID_ORGANIZATION_NAME: nom de structure/groupe requis.');
  }

  const businessDateRaw = cleanStr(obj.businessDate, 16);
  if (businessDateRaw && !isRealIsoDate(businessDateRaw)) {
    throw new Error('INVALID_BUSINESS_DATE: date comptable attendue au format calendaire YYYY-MM-DD.');
  }

  const rawProps = Array.isArray(obj.properties) ? obj.properties : [];
  if (mode === 'SINGLE' && rawProps.length !== 1) {
    throw new Error('INVALID_PROPERTY_COUNT: le mode mono-hotel attend exactement 1 etablissement.');
  }
  if (mode === 'MULTI' && rawProps.length < 2) {
    throw new Error('INVALID_PROPERTY_COUNT: le mode multi-hotels requiert au moins 2 etablissements.');
  }
  if (rawProps.length > 20) {
    throw new Error('INVALID_PROPERTY_COUNT: maximum 20 etablissements par creation.');
  }

  const properties = rawProps.map((p, idx) =>
    validatePropertyInput(p, idx, { businessDate: businessDateRaw })
  );
  return {
    organizationName,
    mode,
    businessDate: businessDateRaw || undefined,
    properties,
  };
}
