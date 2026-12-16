import type { LocaleId } from '../chrome/preferences';
import type { DashboardPeriod } from './dashboardTypes';

export interface DashboardCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly allHotels: string;
  readonly comparedTo: string;
  readonly loading: string;
  readonly refresh: string;
  readonly periods: Record<DashboardPeriod, string>;
  readonly opsSectionTitle: string;
  readonly opsArrivals: string;
  readonly opsArrivalsSub: string;
  readonly opsDepartures: string;
  readonly opsDeparturesUnpaid: string;
  readonly opsDeparturesSettled: string;
  readonly opsOccupancy: string;
  readonly opsClean: string;
  readonly opsDirty: string;
  readonly opsOoo: string;
  readonly opsAlerts: string;
  readonly opsNoAlerts: string;
  readonly alertQueue: string;
  readonly alertUnpaidDep: string;
  readonly alertOpenCashier: string;
  readonly alertTraces: string;
  readonly alertSkipSleep: string;
  readonly finSectionTitle: string;
  readonly kpiOccupancy: string;
  readonly kpiAdr: string;
  readonly kpiRevpar: string;
  readonly kpiTotalRev: string;
  readonly kpiAccommodation: string;
  readonly kpiRestExtras: string;
  readonly kpiCollections: string;
  readonly kpiOutstanding: string;
  readonly kpiDirectBill: string;
  readonly prevLabel: string;
  readonly chartTitle: string;
  readonly chartModeRev: string;
  readonly chartModeOcc: string;
  readonly chartCurrentLegend: string;
  readonly chartPrevLegend: string;
  readonly chartN1Marker: string;
  readonly payMethodsTitle: string;
  readonly bookingSourcesTitle: string;
  readonly paymentLabels: Record<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL', string>;
  readonly sourceLabels: Record<'DIRECT' | 'WALK_IN' | 'CORPORATE' | 'OTA', string>;
  readonly multiTableTitle: string;
  readonly multiTableHint: string;
  readonly colHotel: string;
  readonly colStars: string;
  readonly colOcc: string;
  readonly colAdr: string;
  readonly colRevpar: string;
  readonly colRevenue: string;
  readonly colDelta: string;
  readonly colAlerts: string;
  readonly roomNightsUnit: string;
  readonly resShort: string;
}

export const DASHBOARD_I18N: Record<LocaleId, DashboardCopy> = {
  fr: {
    title: 'Tableau de bord Direction & Opérations',
    subtitle: 'Indicateurs temps réel issus du grand livre SQL et de l’inventaire physique.',
    allHotels: 'Tous les hôtels (Consolidé)',
    comparedTo: 'vs',
    loading: 'Agrégation des indicateurs en cours...',
    refresh: 'Actualiser',
    periods: { day: 'Aujourd’hui', week: 'Semaine', month: 'Mois', year: 'Année' },
    opsSectionTitle: 'Opérations en direct',
    opsArrivals: 'Arrivées du jour',
    opsArrivalsSub: 'enregistrées / attendues',
    opsDepartures: 'Départs du jour',
    opsDeparturesUnpaid: 'impayé(s)',
    opsDeparturesSettled: 'Tous soldés',
    opsOccupancy: 'Occupation immédiate',
    opsClean: 'Propres',
    opsDirty: 'À nettoyer',
    opsOoo: 'OOO',
    opsAlerts: 'Alertes actives',
    opsNoAlerts: 'Aucune alerte critique',
    alertQueue: 'File d’attente',
    alertUnpaidDep: 'Départs impayés',
    alertOpenCashier: 'Caisses ouvertes',
    alertTraces: 'Traces du jour',
    alertSkipSleep: 'Écarts Skip/Sleep',
    finSectionTitle: 'Performance & Finance',
    kpiOccupancy: 'Taux d’occupation',
    kpiAdr: 'ADR (Tarif moyen)',
    kpiRevpar: 'RevPAR',
    kpiTotalRev: 'Chiffre d’affaires total',
    kpiAccommodation: 'Hébergement',
    kpiRestExtras: 'Restaurant & Extras',
    kpiCollections: 'Encaissements réels',
    kpiOutstanding: 'Impayés',
    kpiDirectBill: 'Direct Bill',
    prevLabel: 'Préc.',
    chartTitle: 'Évolution comparative',
    chartModeRev: 'Revenus (DA)',
    chartModeOcc: 'Occupation (%)',
    chartCurrentLegend: 'Période en cours',
    chartPrevLegend: 'Période précédente',
    chartN1Marker: 'Repère N-1',
    payMethodsTitle: 'Moyens de paiement',
    bookingSourcesTitle: 'Sources de réservation',
    paymentLabels: {
      CASH: 'Espèces DZD',
      CARD: 'CIB / Edahabia',
      BANK_TRANSFER: 'Virement bancaire',
      DIRECT_BILL: 'Direct Bill Corporate',
    },
    sourceLabels: {
      DIRECT: 'Direct hôtel',
      WALK_IN: 'Walk-in',
      CORPORATE: 'Corporate / Sociétés',
      OTA: 'OTA / Agences',
    },
    multiTableTitle: 'Comparatif consolidé Multi-Hôtels',
    multiTableHint: 'Cliquez sur une ligne pour filtrer immédiatement le tableau de bord sur cet hôtel.',
    colHotel: 'Établissement',
    colStars: 'Étoiles',
    colOcc: 'Occ. %',
    colAdr: 'ADR',
    colRevpar: 'RevPAR',
    colRevenue: 'CA Période',
    colDelta: 'Delta',
    colAlerts: 'Alertes',
    roomNightsUnit: 'nuitées',
    resShort: 'rés.',
  },
  en: {
    title: 'Executive & Operations Dashboard',
    subtitle: 'Live metrics aggregated directly from SQL ledger entries and physical room inventory.',
    allHotels: 'All properties (Consolidated)',
    comparedTo: 'vs',
    loading: 'Aggregating operational and financial KPIs...',
    refresh: 'Refresh',
    periods: { day: 'Today', week: 'Week', month: 'Month', year: 'Year' },
    opsSectionTitle: 'Live Operations',
    opsArrivals: 'Today’s Arrivals',
    opsArrivalsSub: 'checked-in / expected',
    opsDepartures: 'Today’s Departures',
    opsDeparturesUnpaid: 'unsettled',
    opsDeparturesSettled: 'All settled',
    opsOccupancy: 'Live Occupancy',
    opsClean: 'Clean',
    opsDirty: 'Dirty / Pickup',
    opsOoo: 'OOO',
    opsAlerts: 'Active Alerts',
    opsNoAlerts: 'No active alerts',
    alertQueue: 'Queue guests',
    alertUnpaidDep: 'Unsettled departures',
    alertOpenCashier: 'Open cashiers',
    alertTraces: 'Today’s traces',
    alertSkipSleep: 'Skip/Sleep discrepancies',
    finSectionTitle: 'Performance & Finance',
    kpiOccupancy: 'Occupancy Rate',
    kpiAdr: 'ADR (Avg Daily Rate)',
    kpiRevpar: 'RevPAR',
    kpiTotalRev: 'Total Revenue',
    kpiAccommodation: 'Accommodation',
    kpiRestExtras: 'Restaurant & Extras',
    kpiCollections: 'Actual Collections',
    kpiOutstanding: 'Outstanding',
    kpiDirectBill: 'Direct Bill',
    prevLabel: 'Prev.',
    chartTitle: 'Comparative Trend',
    chartModeRev: 'Revenue (DZD)',
    chartModeOcc: 'Occupancy (%)',
    chartCurrentLegend: 'Current period',
    chartPrevLegend: 'Previous period',
    chartN1Marker: 'Prior Year N-1',
    payMethodsTitle: 'Payment Methods',
    bookingSourcesTitle: 'Booking Sources',
    paymentLabels: {
      CASH: 'Cash DZD',
      CARD: 'CIB / Edahabia',
      BANK_TRANSFER: 'Bank Transfer',
      DIRECT_BILL: 'Corporate Direct Bill',
    },
    sourceLabels: {
      DIRECT: 'Direct Hotel',
      WALK_IN: 'Walk-in',
      CORPORATE: 'Corporate',
      OTA: 'OTA / Agencies',
    },
    multiTableTitle: 'Multi-Property Group Comparison',
    multiTableHint: 'Click any row to filter the dashboard immediately to that property.',
    colHotel: 'Property',
    colStars: 'Stars',
    colOcc: 'Occ. %',
    colAdr: 'ADR',
    colRevpar: 'RevPAR',
    colRevenue: 'Revenue',
    colDelta: 'Delta',
    colAlerts: 'Alerts',
    roomNightsUnit: 'room-nights',
    resShort: 'res.',
  },
  ar: {
    title: 'لوحة قيادة الإدارة والعمليات',
    subtitle: 'مؤشرات مباشرة مستخرجة من دفتر الأستاذ SQL ومخزون الغرف الفعلي.',
    allHotels: 'جميع الفنادق (مجمع)',
    comparedTo: 'مقابل',
    loading: 'جارٍ تجميع مؤشرات الأداء...',
    refresh: 'تحديث',
    periods: { day: 'اليوم', week: 'الأسبوع', month: 'الشهر', year: 'السنة' },
    opsSectionTitle: 'العمليات المباشرة',
    opsArrivals: 'الوصول اليوم',
    opsArrivalsSub: 'مسجل / متوقع',
    opsDepartures: 'المغادرة اليوم',
    opsDeparturesUnpaid: 'غير مسددة',
    opsDeparturesSettled: 'الكل مسدد',
    opsOccupancy: 'الإشغال الفوري',
    opsClean: 'نظيفة',
    opsDirty: 'للتنظيف',
    opsOoo: 'خارج الخدمة',
    opsAlerts: 'التنبيهات النشطة',
    opsNoAlerts: 'لا توجد تنبيهات حرجة',
    alertQueue: 'قائمة الانتظار',
    alertUnpaidDep: 'مغادرات غير مسددة',
    alertOpenCashier: 'صناديق مفتوحة',
    alertTraces: 'مهام اليوم',
    alertSkipSleep: 'فوارق الغرف',
    finSectionTitle: 'الأداء والمالية',
    kpiOccupancy: 'نسبة الإشغال',
    kpiAdr: 'متوسط السعر ADR',
    kpiRevpar: 'العائد للغرفة RevPAR',
    kpiTotalRev: 'إجمالي الإيرادات',
    kpiAccommodation: 'الإيواء',
    kpiRestExtras: 'المطعم والخدمات',
    kpiCollections: 'التحصيلات الفعلية',
    kpiOutstanding: 'المستحقات',
    kpiDirectBill: 'فوترة الشركات',
    prevLabel: 'السابق',
    chartTitle: 'التطور المقارن',
    chartModeRev: 'الإيرادات (دج)',
    chartModeOcc: 'الإشغال (%)',
    chartCurrentLegend: 'الفترة الحالية',
    chartPrevLegend: 'الفترة السابقة',
    chartN1Marker: 'مرجع العام الماضي',
    payMethodsTitle: 'وسائل الدفع',
    bookingSourcesTitle: 'مصادر الحجز',
    paymentLabels: {
      CASH: 'نقداً دج',
      CARD: 'بطاقة CIB / الذهبية',
      BANK_TRANSFER: 'تحويل بنكي',
      DIRECT_BILL: 'فوترة شركات',
    },
    sourceLabels: {
      DIRECT: 'حجز مباشر',
      WALK_IN: 'نزيل عابر',
      CORPORATE: 'شركات',
      OTA: 'وكالات ومنصات',
    },
    multiTableTitle: 'المقارنة المجمعة للفنادق',
    multiTableHint: 'انقر على أي صف لتصفية لوحة القيادة مباشرة على ذلك الفندق.',
    colHotel: 'الفندق',
    colStars: 'النجوم',
    colOcc: 'الإشغال',
    colAdr: 'ADR',
    colRevpar: 'RevPAR',
    colRevenue: 'الإيرادات',
    colDelta: 'التغير',
    colAlerts: 'التنبيهات',
    roomNightsUnit: 'ليالي',
    resShort: 'حجز',
  },
};
