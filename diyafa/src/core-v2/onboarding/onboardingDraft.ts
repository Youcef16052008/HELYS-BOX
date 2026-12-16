import { TOURIST_TAX_DA_BY_STARS } from './onboardingI18n';

export type OnboardingServiceKey = 'breakfast' | 'restaurant' | 'conference' | 'laundry';
export type PropertyTypeKey = 'URBAN_BUSINESS' | 'RESORT' | 'BOUTIQUE' | 'APARTHOTEL' | 'RESIDENCE';

export interface RoomTypeDraft {
  id: string;
  code: string;
  name: string;
  maxAdults: number;
  maxChildren: number;
  baseRateDa: number;
}

export interface FloorBatchDraft {
  id: string;
  floor: string;
  startNumber: number;
  endNumber: number;
  roomTypeCode: string;
}

export interface HotelDraft {
  id: string;
  name: string;
  propertyType: PropertyTypeKey;
  starRating: number;
  wilaya: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  nif: string;
  nis: string;
  rc: string;
  ai: string;
  vatAccommodationPct: number;
  vatFbPct: number;
  touristTaxDa: number;
  checkinTime: string;
  checkoutTime: string;
  nightAuditHour: string;
  noPostCashWithoutDeposit: boolean;
  enabledServices: OnboardingServiceKey[];
  roomTypes: RoomTypeDraft[];
  floors: FloorBatchDraft[];
}

export function createDefaultHotelDraft(index: number, initialName?: string): HotelDraft {
  const starRating = index === 0 ? 4 : 5;
  const wilaya = index === 0 ? '16 - Alger' : index === 1 ? '31 - Oran' : '25 - Constantine';
  const city = index === 0 ? 'Alger' : index === 1 ? 'Oran' : 'Constantine';
  return {
    id: `hotel-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    name: initialName || (index === 0 ? 'Hôtel El Bahia Prestige' : `Hôtel Royal ${city}`),
    propertyType: index === 0 ? 'URBAN_BUSINESS' : 'RESORT',
    starRating,
    wilaya,
    city,
    address: '',
    phone: '',
    email: '',
    nif: '',
    nis: '',
    rc: '',
    ai: '',
    vatAccommodationPct: 9,
    vatFbPct: 19,
    touristTaxDa: TOURIST_TAX_DA_BY_STARS[starRating] ?? 500,
    checkinTime: '14:00',
    checkoutTime: '12:00',
    nightAuditHour: '02:00',
    noPostCashWithoutDeposit: true,
    enabledServices: ['breakfast', 'restaurant'],
    roomTypes: [
      { id: `rt-std-${index}`, code: 'DBL', name: 'Double Standard', maxAdults: 2, maxChildren: 1, baseRateDa: 14000 },
      { id: `rt-dlx-${index}`, code: 'DLX', name: 'Deluxe Supérieure', maxAdults: 2, maxChildren: 2, baseRateDa: 19500 },
      { id: `rt-ste-${index}`, code: 'STE', name: 'Suite Exécutive', maxAdults: 4, maxChildren: 2, baseRateDa: 32000 },
    ],
    floors: [
      { id: `fl-1-${index}`, floor: '1', startNumber: 101, endNumber: 110, roomTypeCode: 'DBL' },
      { id: `fl-2-${index}`, floor: '2', startNumber: 201, endNumber: 206, roomTypeCode: 'DLX' },
      { id: `fl-3-${index}`, floor: '3', startNumber: 301, endNumber: 304, roomTypeCode: 'STE' },
    ],
  };
}

export interface StudioPreviewSnapshot {
  totalRooms: number;
  floorCount: number;
  avgRateDa: number;
  dailyPotentialDa: number;
  monthlyProjectedDa: number;
  estRevparDa: number;
  duplicates: string[];
  byCategory: Array<{ code: string; name: string; count: number; sharePct: number; baseRateDa: number }>;
  byFloor: Array<{ floor: string; count: number; dailyPotentialDa: number; rooms: Array<{ num: string; code: string; isDup: boolean }> }>;
}

export function computeHotelStudioPreview(hotel: HotelDraft, occupancyPct: number): StudioPreviewSnapshot {
  const rateByCode = new Map(hotel.roomTypes.map((rt) => [rt.code.toUpperCase(), rt]));
  const countByCode = new Map<string, number>();
  const seen = new Set<string>();
  const duplicatesSet = new Set<string>();
  const floorMap = new Map<string, { count: number; dailyPotentialDa: number; rooms: Array<{ num: string; code: string; isDup: boolean }> }>();

  let totalRooms = 0;
  let dailyPotentialDa = 0;

  for (const batch of hotel.floors) {
    const start = Math.trunc(Number(batch.startNumber));
    const end = Math.trunc(Number(batch.endNumber));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end < start || end - start > 200) {
      continue;
    }
    const code = batch.roomTypeCode.toUpperCase();
    const rateDa = rateByCode.get(code)?.baseRateDa ?? 0;
    const floorKey = batch.floor.trim() || '1';
    if (!floorMap.has(floorKey)) {
      floorMap.set(floorKey, { count: 0, dailyPotentialDa: 0, rooms: [] });
    }
    const fEntry = floorMap.get(floorKey)!;

    for (let n = start; n <= end; n += 1) {
      const num = String(n);
      const isDup = seen.has(num);
      if (isDup) duplicatesSet.add(num);
      seen.add(num);
      totalRooms += 1;
      dailyPotentialDa += rateDa;
      countByCode.set(code, (countByCode.get(code) ?? 0) + 1);
      fEntry.count += 1;
      fEntry.dailyPotentialDa += rateDa;
      fEntry.rooms.push({ num, code, isDup });
    }
  }

  const avgRateDa = totalRooms > 0 ? Math.round(dailyPotentialDa / totalRooms) : 0;
  const occRatio = Math.max(0, Math.min(1, occupancyPct / 100));
  const estRevparDa = Math.round(avgRateDa * occRatio);
  const monthlyProjectedDa = Math.round(dailyPotentialDa * occRatio * 30);

  const byCategory = hotel.roomTypes.map((rt) => {
    const c = countByCode.get(rt.code.toUpperCase()) ?? 0;
    return {
      code: rt.code.toUpperCase(),
      name: rt.name,
      count: c,
      sharePct: totalRooms > 0 ? Math.round((c / totalRooms) * 1000) / 10 : 0,
      baseRateDa: rt.baseRateDa,
    };
  });

  const byFloor = Array.from(floorMap.entries()).map(([floor, data]) => ({
    floor,
    count: data.count,
    dailyPotentialDa: data.dailyPotentialDa,
    rooms: data.rooms,
  }));

  return {
    totalRooms,
    floorCount: byFloor.length,
    avgRateDa,
    dailyPotentialDa,
    monthlyProjectedDa,
    estRevparDa,
    duplicates: Array.from(duplicatesSet),
    byCategory,
    byFloor,
  };
}

export function toOnboardingApiProperty(hotel: HotelDraft) {
  return {
    name: hotel.name.trim(),
    propertyType: hotel.propertyType,
    starRating: hotel.starRating,
    wilaya: hotel.wilaya,
    city: hotel.city.trim() || hotel.wilaya.replace(/^\d+\s*-\s*/, ''),
    address: hotel.address.trim(),
    phone: hotel.phone.trim(),
    email: hotel.email.trim(),
    nif: hotel.nif.trim(),
    nis: hotel.nis.trim(),
    rc: hotel.rc.trim(),
    ai: hotel.ai.trim(),
    currencyCode: 'DZD',
    vatAccommodationBps: Math.round(hotel.vatAccommodationPct * 100),
    vatFbBps: Math.round(hotel.vatFbPct * 100),
    touristTaxMinor: Math.round(hotel.touristTaxDa * 100),
    checkinTime: hotel.checkinTime,
    checkoutTime: hotel.checkoutTime,
    nightAuditHour: hotel.nightAuditHour,
    noPostCashWithoutDeposit: hotel.noPostCashWithoutDeposit,
    enabledServices: hotel.enabledServices,
    roomTypes: hotel.roomTypes.map((rt) => ({
      code: rt.code.trim().toUpperCase(),
      name: rt.name.trim(),
      maxAdults: rt.maxAdults,
      maxChildren: rt.maxChildren,
      baseRateMinor: Math.round(rt.baseRateDa * 100),
    })),
    floors: hotel.floors.map((f) => ({
      floor: f.floor.trim() || '1',
      startNumber: Math.trunc(Number(f.startNumber)),
      endNumber: Math.trunc(Number(f.endNumber)),
      roomTypeCode: f.roomTypeCode.trim().toUpperCase(),
    })),
  };
}
