import type { AppLocale } from '../chrome/preferences';

export type HkVisualState = 'DIRTY' | 'PICKUP' | 'CLEAN' | 'INSPECTED' | 'OOO';

export interface HkBoardRow {
  roomId: number;
  roomNumber: string;
  floor: string | null;
  roomTypeCode: string;
  hkStatus: 'DIRTY' | 'PICKUP' | 'CLEAN' | 'INSPECTED';
  foStatus: 'VACANT' | 'OCCUPIED';
  nextArrivalEta: string | null;
  queueEnteredAt: string | null;
  vipLevel: string | null;
  isOoo?: boolean;
  dirtySince?: string | null;
  oooSince?: string | null;
  oooReason?: string | null;
  hkReportedOccupancy?: 'VACANT' | 'OCCUPIED' | null;
  hkReportedPersons?: number | null;
  hkReportedAt?: string | null;
}

export interface RoomBlockRow {
  id: number;
  roomId: number;
  roomNumber?: string;
  blockType: 'OOO' | 'OOS';
  startDate: string;
  endDate: string;
  reason: string;
}

export interface HkDiscrepancyRow {
  roomId: number;
  roomNumber: string;
  floor: string | null;
  foStatus: 'VACANT' | 'OCCUPIED';
  hkReportedOccupancy: 'VACANT' | 'OCCUPIED';
  pmsPersons: number;
  hkReportedPersons: number | null;
  discrepancyType: 'SLEEP' | 'SKIP' | 'PERSONS';
  reportedAt: string | null;
}

export const HK_STATE_STYLES: Record<
  HkVisualState,
  { readonly bg: string; readonly border: string; readonly badge: string; readonly text: string }
> = {
  DIRTY: {
    bg: 'bg-rose-600/12',
    border: 'border-rose-500/60',
    badge: 'bg-rose-600 text-white',
    text: 'text-rose-700',
  },
  PICKUP: {
    bg: 'bg-amber-500/15',
    border: 'border-amber-500/70',
    badge: 'bg-amber-500 text-slate-950',
    text: 'text-amber-800',
  },
  CLEAN: {
    bg: 'bg-sky-600/12',
    border: 'border-sky-500/60',
    badge: 'bg-sky-600 text-white',
    text: 'text-sky-800',
  },
  INSPECTED: {
    bg: 'bg-emerald-600/12',
    border: 'border-emerald-500/60',
    badge: 'bg-emerald-600 text-white',
    text: 'text-emerald-800',
  },
  OOO: {
    bg: 'bg-orange-600/15',
    border: 'border-orange-500/70',
    badge: 'bg-orange-600 text-white',
    text: 'text-orange-800',
  },
};

export interface HkDict {
  readonly title: string;
  readonly subtitle: string;
  readonly allFloors: string;
  readonly floorPrefix: string;
  readonly modeTactile: string;
  readonly modeDesktop: string;
  readonly vacant: string;
  readonly occupied: string;
  readonly queuePriority: string;
  readonly statusSection: string;
  readonly physicalSection: string;
  readonly personsLabel: string;
  readonly confirmPhysical: string;
  readonly maintenanceSection: string;
  readonly repairToPickup: string;
  readonly openOoo: string;
  readonly openOos: string;
  readonly closeSheet: string;
  readonly discrepanciesTitle: string;
  readonly noDiscrepancies: string;
  readonly states: Record<HkVisualState, string>;
  readonly presets: readonly string[];
}

export const HK_I18N: Record<AppLocale, HkDict> = {
  fr: {
    title: 'Étages & Maintenance (PWA Tactile)',
    subtitle: 'Zéro donnée financière · 3 taps maximum',
    allFloors: 'Tous les étages',
    floorPrefix: 'Étage',
    modeTactile: 'Mobile Tactile (PWA)',
    modeDesktop: 'Tableau Desktop',
    vacant: 'Vacante',
    occupied: 'Occupée',
    queuePriority: 'Client en file',
    statusSection: '1 · Statut ménage (1 tap)',
    physicalSection: '2 · Contre-contrôle physique (Sleep / Skip / Personnes)',
    personsLabel: 'Nombre de personnes constatées',
    confirmPhysical: 'Valider le constat physique',
    maintenanceSection: '3 · Ticket Maintenance (zéro clavier)',
    repairToPickup: 'Réparé → Passer en Retouche (Pickup)',
    openOoo: 'Mettre Hors Service (OOO)',
    openOos: 'Signaler OOS (reste vendable)',
    closeSheet: 'Fermer',
    discrepanciesTitle: 'Écarts physiques actifs (Réception vs Étages)',
    noDiscrepancies: 'Aucun écart physique détecté.',
    states: {
      DIRTY: 'Sale',
      PICKUP: 'Retouche',
      CLEAN: 'Propre',
      INSPECTED: 'Inspectée',
      OOO: 'Hors Service',
    },
    presets: ['Fuite / Plomberie', 'Climatisation / Chauffage', 'Électricité / Éclairage', 'Serrure / Porte'],
  },
  ar: {
    title: 'التدبير المنزلي والصيانة (واجهة لمسية)',
    subtitle: 'بدون بيانات مالية · 3 نقرات كحد أقصى',
    allFloors: 'كل الطوابق',
    floorPrefix: 'طابق',
    modeTactile: 'واجهة الجوال اللمسية',
    modeDesktop: 'جدول المكتب',
    vacant: 'شاغرة',
    occupied: 'مشغولة',
    queuePriority: 'نزيل بالانتظار',
    statusSection: '1 · حالة النظافة (نقرة واحدة)',
    physicalSection: '2 · الفحص الميداني (Sleep / Skip / عدد النزلاء)',
    personsLabel: 'عدد الأشخاص الملاحظين',
    confirmPhysical: 'تأكيد الفحص الميداني',
    maintenanceSection: '3 · تذكرة الصيانة (بدون لوحة مفاتيح)',
    repairToPickup: 'تم الإصلاح ← تحويل إلى رتوش (Pickup)',
    openOoo: 'إيقاف الغرفة للصيانة (OOO)',
    openOos: 'ملاحظة OOS (تبقى قابلة للبيع)',
    closeSheet: 'إغلاق',
    discrepanciesTitle: 'فوارق الإشغال الميداني (الاستقبال مقابل الطوابق)',
    noDiscrepancies: 'لا توجد فوارق ميدانية حالياً.',
    states: {
      DIRTY: 'متسخة',
      PICKUP: 'رتوش',
      CLEAN: 'نظيفة',
      INSPECTED: 'مفحوصة',
      OOO: 'خارج الخدمة',
    },
    presets: ['تسرب مياه / سباكة', 'التكييف / التدفئة', 'الكهرباء / الإنارة', 'القفل / الباب'],
  },
  en: {
    title: 'Housekeeping & Maintenance (Touch PWA)',
    subtitle: 'Zero financial data · 3-tap workflow',
    allFloors: 'All floors',
    floorPrefix: 'Floor',
    modeTactile: 'Touch Mobile (PWA)',
    modeDesktop: 'Desktop Table',
    vacant: 'Vacant',
    occupied: 'Occupied',
    queuePriority: 'Queued guest',
    statusSection: '1 · Housekeeping Status (1 tap)',
    physicalSection: '2 · Physical Check (Sleep / Skip / Persons)',
    personsLabel: 'Observed persons',
    confirmPhysical: 'Confirm physical report',
    maintenanceSection: '3 · Maintenance Ticket (zero keyboard)',
    repairToPickup: 'Repaired → Set to Pickup',
    openOoo: 'Set Out of Order (OOO)',
    openOos: 'Flag OOS (stays sellable)',
    closeSheet: 'Close',
    discrepanciesTitle: 'Active Room Discrepancies (FO vs HK)',
    noDiscrepancies: 'No physical discrepancies detected.',
    states: {
      DIRTY: 'Dirty',
      PICKUP: 'Pickup',
      CLEAN: 'Clean',
      INSPECTED: 'Inspected',
      OOO: 'Out of Order',
    },
    presets: ['Plumbing / Leak', 'HVAC / AC', 'Electrical / Lighting', 'Door Lock / Key'],
  },
};

export function resolveVisualState(room: HkBoardRow, hasActiveOoo: boolean): HkVisualState {
  if (room.isOoo || hasActiveOoo) return 'OOO';
  return room.hkStatus;
}
