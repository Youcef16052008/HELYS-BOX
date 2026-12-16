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

// Taxe de séjour algérienne par personne/nuit en centimes (DZD * 100)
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
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanStr(v: unknown, maxLen = 160): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function cleanInt(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

export function getDefaultTouristTaxMinor(starRating: number): number {
  const clamped = Math.max(0, Math.min(5, Math.round(starRating)));
  return TOURIST_TAX_BY_STARS_MINOR[clamped] ?? 0;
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

export function validatePropertyInput(raw: unknown, index: number): OnboardingPropertyInput {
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

  const touristTaxMinor =
    obj.touristTaxMinor === undefined
      ? getDefaultTouristTaxMinor(starRating)
      : cleanInt(obj.touristTaxMinor, getDefaultTouristTaxMinor(starRating));
  if (touristTaxMinor < 0) {
    throw new Error('INVALID_TOURIST_TAX: taxe de sejour negative interdite.');
  }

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
  if (businessDateRaw && !DATE_RE.test(businessDateRaw)) {
    throw new Error('INVALID_BUSINESS_DATE: date comptable attendue au format YYYY-MM-DD.');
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

  const properties = rawProps.map((p, idx) => validatePropertyInput(p, idx));
  return {
    organizationName,
    mode,
    businessDate: businessDateRaw || undefined,
    properties,
  };
}
