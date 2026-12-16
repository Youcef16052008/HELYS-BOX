import type { LocaleId } from '../chrome/preferences';

export const ALGERIA_WILAYAS_LIST: readonly string[] = [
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

export const TOURIST_TAX_DA_BY_STARS: Readonly<Record<number, number>> = {
  0: 0,
  1: 100,
  2: 200,
  3: 300,
  4: 500,
  5: 600,
};

export interface OnboardingCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly steps: readonly [string, string, string, string];
  readonly back: string;
  readonly next: string;
  readonly submit: string;
  readonly submitting: string;
  readonly logout: string;
  readonly step1Heading: string;
  readonly step1Desc: string;
  readonly singleTitle: string;
  readonly singleDesc: string;
  readonly multiTitle: string;
  readonly multiDesc: string;
  readonly orgNameLabel: string;
  readonly addHotelBtn: string;
  readonly removeHotelBtn: string;
  readonly step2Heading: string;
  readonly step2Desc: string;
  readonly hotelNameLabel: string;
  readonly propertyTypeLabel: string;
  readonly starsLabel: string;
  readonly unratedLabel: string;
  readonly wilayaLabel: string;
  readonly cityLabel: string;
  readonly addressLabel: string;
  readonly phoneLabel: string;
  readonly emailLabel: string;
  readonly fiscalHeading: string;
  readonly vatAccLabel: string;
  readonly vatFbLabel: string;
  readonly touristTaxLabel: string;
  readonly step3Heading: string;
  readonly step3Desc: string;
  readonly roomTypesHeading: string;
  readonly addRoomTypeBtn: string;
  readonly floorsHeading: string;
  readonly addFloorBtn: string;
  readonly duplicateRoomsError: string;
  readonly servicesHeading: string;
  readonly step4Heading: string;
  readonly step4Desc: string;
  readonly checkinLabel: string;
  readonly checkoutLabel: string;
  readonly nightAuditLabel: string;
  readonly noPostLabel: string;
  readonly noPostDesc: string;
  readonly summaryHeading: string;
  readonly studioTitle: string;
  readonly studioSubtitle: string;
  readonly studioRooms: string;
  readonly studioFloors: string;
  readonly studioAvgRate: string;
  readonly studioDonutTitle: string;
  readonly studioFloorBarsTitle: string;
  readonly studioSimTitle: string;
  readonly studioProjectedCa: string;
  readonly studioEstRevpar: string;
  readonly studioGridTitle: string;
  readonly studioMultiTitle: string;
  readonly colCode: string;
  readonly colCategoryName: string;
  readonly colRateDa: string;
  readonly colFloor: string;
  readonly colFrom: string;
  readonly colTo: string;
  readonly colCategory: string;
  readonly floorPrefix: string;
  readonly roomsShort: string;
  readonly catsShort: string;
  readonly perDayUnit: string;
  readonly colHotelShort: string;
  readonly colRevMonth: string;
  readonly propertyTypes: Record<string, string>;
  readonly services: Record<'breakfast' | 'restaurant' | 'conference' | 'laundry', { label: string; desc: string }>;
}

export const ONBOARDING_I18N: Record<LocaleId, OnboardingCopy> = {
  fr: {
    title: 'Configuration de votre Exploitation',
    subtitle: 'Structurez votre hôtel, votre inventaire et vos paramètres fiscaux en une transaction atomique.',
    steps: ['01 · Structure', '02 · Identité & Fiscalité', '03 · Inventaire & Étages', '04 · Règles & Validation'],
    back: 'Précédent',
    next: 'Continuer',
    submit: 'Créer et lancer le Dashboard',
    submitting: 'Initialisation SQL atomique...',
    logout: 'Déconnexion',
    step1Heading: 'Structure d’exploitation',
    step1Desc: 'Choisissez entre un établissement indépendant ou un groupe multi-hôtels.',
    singleTitle: 'Un seul hôtel (Mono-hôtel)',
    singleDesc: 'Interface directe sans sélecteur d’établissement. Évolutif vers Multi-hôtels à tout moment.',
    multiTitle: 'Groupe / Multi-hôtels',
    multiDesc: 'Pilotez 2+ établissements cloisonnés avec consolidation Direction et sélecteur instantané.',
    orgNameLabel: 'Nom de la structure ou du groupe',
    addHotelBtn: '+ Ajouter un hôtel',
    removeHotelBtn: 'Retirer',
    step2Heading: 'Classification & Identité officielle',
    step2Desc: 'Identité commerciale, classement étoiles algérien et mentions fiscales réglementaires.',
    hotelNameLabel: 'Nom commercial de l’établissement',
    propertyTypeLabel: 'Typologie d’établissement',
    starsLabel: 'Classement officiel',
    unratedLabel: 'Non classé',
    wilayaLabel: 'Wilaya (58 wilayas)',
    cityLabel: 'Commune / Ville',
    addressLabel: 'Adresse complète',
    phoneLabel: 'Téléphone',
    emailLabel: 'Email officiel',
    fiscalHeading: 'Identifiants fiscaux & Taxes (Algérie)',
    vatAccLabel: 'TVA Hébergement (%)',
    vatFbLabel: 'TVA Restauration & Extras (%)',
    touristTaxLabel: 'Taxe de séjour / pers / nuit (DA)',
    step3Heading: 'Inventaire, Générateur d’Étages & Services',
    step3Desc: 'Déclarez vos catégories tarifaires et générez vos chambres par étage avec contrôle anti-doublon.',
    roomTypesHeading: 'Catégories de chambres',
    addRoomTypeBtn: '+ Catégorie',
    floorsHeading: 'Générateur de chambres par étage',
    addFloorBtn: '+ Ajouter un étage',
    duplicateRoomsError: 'Doublons détectés dans les numéros de chambres :',
    servicesHeading: 'Services opérationnels activés',
    step4Heading: 'Règles opérationnelles & Finalisation',
    step4Desc: 'Horaires de réception, clôture Night Audit et récapitulatif avant création atomique.',
    checkinLabel: 'Heure Check-in',
    checkoutLabel: 'Heure Check-out',
    nightAuditLabel: 'Heure cible Night Audit',
    noPostLabel: 'Politique No-Post espèces sans acompte',
    noPostDesc: 'Bloque automatiquement les imputations chambre si le client paie en espèces sans dépôt.',
    summaryHeading: 'Récapitulatif de déploiement',
    studioTitle: 'Studio de Graphes Live',
    studioSubtitle: 'Projection instantanée recalculée à chaque saisie',
    studioRooms: 'Chambres',
    studioFloors: 'Étages',
    studioAvgRate: 'Tarif moy.',
    studioDonutTitle: 'Répartition par catégorie',
    studioFloorBarsTitle: 'Capacité & CA potentiel / jour par étage',
    studioSimTitle: 'Simulateur d’occupation mensuelle',
    studioProjectedCa: 'CA mensuel projeté',
    studioEstRevpar: 'RevPAR estimé',
    studioGridTitle: 'Plan architectural par étage',
    studioMultiTitle: 'Comparatif instantané du groupe',
    colCode: 'Code',
    colCategoryName: 'Libellé catégorie',
    colRateDa: 'Tarif (DA)',
    colFloor: 'Étage',
    colFrom: 'N° début',
    colTo: 'N° fin',
    colCategory: 'Catégorie',
    floorPrefix: 'Étage',
    roomsShort: 'ch.',
    catsShort: 'cat.',
    perDayUnit: '/j',
    colHotelShort: 'Hôtel',
    colRevMonth: 'CA/mois',
    propertyTypes: {
      URBAN_BUSINESS: 'Hôtel Urbain / Affaires',
      RESORT: 'Resort / Balnéaire',
      BOUTIQUE: 'Hôtel Boutique',
      APARTHOTEL: 'Appart-Hôtel',
      RESIDENCE: 'Résidence Hôtelière',
    },
    services: {
      breakfast: { label: 'Petit-déjeuner', desc: 'Buffet matinal & plans tarifaires BB' },
      restaurant: { label: 'Restaurant', desc: 'Salle, demi-pension & room service' },
      conference: { label: 'Salles & Conférences', desc: 'Séminaires, banquets & événements' },
      laundry: { label: 'Blanchisserie & Économat', desc: 'Pressing client & intendance' },
    },
  },
  en: {
    title: 'Property Setup Studio',
    subtitle: 'Structure your hotel, room inventory, and fiscal settings in a single atomic transaction.',
    steps: ['01 · Structure', '02 · Identity & Tax', '03 · Inventory & Floors', '04 · Rules & Launch'],
    back: 'Back',
    next: 'Continue',
    submit: 'Create & Open Dashboard',
    submitting: 'Running atomic SQL setup...',
    logout: 'Sign out',
    step1Heading: 'Operating Structure',
    step1Desc: 'Choose between a standalone hotel or a multi-property hospitality group.',
    singleTitle: 'Single Hotel',
    singleDesc: 'Streamlined workspace with no property switcher. Upgrade to Multi-hotel anytime.',
    multiTitle: 'Multi-Hotel Group',
    multiDesc: 'Operate 2+ isolated properties with executive group consolidation and quick switching.',
    orgNameLabel: 'Organization or group name',
    addHotelBtn: '+ Add property',
    removeHotelBtn: 'Remove',
    step2Heading: 'Classification & Official Identity',
    step2Desc: 'Commercial identity, official star rating, and Algerian fiscal compliance details.',
    hotelNameLabel: 'Commercial property name',
    propertyTypeLabel: 'Property type',
    starsLabel: 'Star classification',
    unratedLabel: 'Unrated',
    wilayaLabel: 'Wilaya (58 provinces)',
    cityLabel: 'City / Municipality',
    addressLabel: 'Street address',
    phoneLabel: 'Phone',
    emailLabel: 'Official email',
    fiscalHeading: 'Fiscal IDs & Taxes (Algeria)',
    vatAccLabel: 'Accommodation VAT (%)',
    vatFbLabel: 'Restaurant & Extras VAT (%)',
    touristTaxLabel: 'Tourist tax / guest / night (DZD)',
    step3Heading: 'Inventory, Floor Batch Generator & Services',
    step3Desc: 'Define room categories and batch-generate physical rooms per floor with live duplicate detection.',
    roomTypesHeading: 'Room Categories',
    addRoomTypeBtn: '+ Category',
    floorsHeading: 'Floor Room Generator',
    addFloorBtn: '+ Add floor',
    duplicateRoomsError: 'Duplicate room numbers detected:',
    servicesHeading: 'Active Operational Services',
    step4Heading: 'Operational Rules & Atomic Launch',
    step4Desc: 'Front desk schedules, Night Audit target, and full deployment summary.',
    checkinLabel: 'Check-in time',
    checkoutLabel: 'Check-out time',
    nightAuditLabel: 'Night Audit target hour',
    noPostLabel: 'No-Post policy on cash without deposit',
    noPostDesc: 'Automatically prevents room postings for cash guests without an upfront deposit.',
    summaryHeading: 'Deployment Summary',
    studioTitle: 'Live Graph Studio',
    studioSubtitle: 'Real-time projections recalculated on every input',
    studioRooms: 'Rooms',
    studioFloors: 'Floors',
    studioAvgRate: 'Avg rate',
    studioDonutTitle: 'Distribution by Category',
    studioFloorBarsTitle: 'Capacity & Daily Potential Revenue by Floor',
    studioSimTitle: 'Monthly Occupancy Simulator',
    studioProjectedCa: 'Projected Monthly Rev.',
    studioEstRevpar: 'Estimated RevPAR',
    studioGridTitle: 'Architectural Floor Preview',
    studioMultiTitle: 'Instant Multi-Hotel Comparison',
    colCode: 'Code',
    colCategoryName: 'Category name',
    colRateDa: 'Rate (DZD)',
    colFloor: 'Floor',
    colFrom: 'From #',
    colTo: 'To #',
    colCategory: 'Category',
    floorPrefix: 'Floor',
    roomsShort: 'rms',
    catsShort: 'cat.',
    perDayUnit: '/d',
    colHotelShort: 'Hotel',
    colRevMonth: 'Rev/mo',
    propertyTypes: {
      URBAN_BUSINESS: 'Urban / Business Hotel',
      RESORT: 'Resort / Seaside',
      BOUTIQUE: 'Boutique Hotel',
      APARTHOTEL: 'Aparthotel',
      RESIDENCE: 'Serviced Residence',
    },
    services: {
      breakfast: { label: 'Breakfast', desc: 'Morning buffet & BB rate plans' },
      restaurant: { label: 'Restaurant', desc: 'Dining room, half-board & room service' },
      conference: { label: 'Meetings & Conferences', desc: 'Seminars, banquets & corporate halls' },
      laundry: { label: 'Laundry & Stores', desc: 'Guest pressing & housekeeping stores' },
    },
  },
  ar: {
    title: 'إعداد الهيكل الفندقي',
    subtitle: 'قم بتهيئة فندقك ومخزون الغرف والضرائب في معاملة ذرية واحدة.',
    steps: ['01 · الهيكل', '02 · الهوية والضرائب', '03 · الغرف والطوابق', '04 · القواعد والتأكيد'],
    back: 'السابق',
    next: 'متابعة',
    submit: 'إنشاء وفتح لوحة القيادة',
    submitting: 'جارٍ التهيئة الذرية...',
    logout: 'تسجيل الخروج',
    step1Heading: 'هيكل الاستغلال الفندقي',
    step1Desc: 'اختر بين فندق مستقل أو مجموعة متعددة الفنادق.',
    singleTitle: 'فندق واحد (أحادي)',
    singleDesc: 'واجهة مباشرة بدون محدد فنادق مع إمكانية الترقية لاحقاً دون فقدان بيانات.',
    multiTitle: 'مجموعة / متعدد الفنادق',
    multiDesc: 'إدارة فندقين أو أكثر بعزل تام للبيانات وتقارير مجمعة للإدارة.',
    orgNameLabel: 'اسم المؤسسة أو المجموعة الفندقية',
    addHotelBtn: '+ إضافة فندق',
    removeHotelBtn: 'حذف',
    step2Heading: 'التصنيف والهوية الرسمية',
    step2Desc: 'الاسم التجاري، التصنيف بالنجوم والمعرفات الجبائية الجزائرية.',
    hotelNameLabel: 'الاسم التجاري للفندق',
    propertyTypeLabel: 'نوع المؤسسة الفندقية',
    starsLabel: 'التصنيف الرسمي',
    unratedLabel: 'غير مصنف',
    wilayaLabel: 'الولاية (58 ولاية)',
    cityLabel: 'البلدية / المدينة',
    addressLabel: 'العنوان الكامل',
    phoneLabel: 'الهاتف',
    emailLabel: 'البريد الرسمي',
    fiscalHeading: 'المعرفات الجبائية والرسوم (الجزائر)',
    vatAccLabel: 'الرسم على الإيواء (%)',
    vatFbLabel: 'الرسم على الإطعام والخدمات (%)',
    touristTaxLabel: 'رسم الإقامة / شخص / ليلة (دج)',
    step3Heading: 'المخزون، مولد الغرف بالطوابق والخدمات',
    step3Desc: 'حدد فئات الغرف وأنشئ الغرف تلقائياً حسب الطابق مع كشف التكرار الفوري.',
    roomTypesHeading: 'فئات الغرف',
    addRoomTypeBtn: '+ فئة',
    floorsHeading: 'مولد الغرف حسب الطابق',
    addFloorBtn: '+ إضافة طابق',
    duplicateRoomsError: 'تم اكتشاف أرقام غرف مكررة:',
    servicesHeading: 'الخدمات التشغيلية المفعلة',
    step4Heading: 'القواعد التشغيلية والإطلاق الذري',
    step4Desc: 'مواعيد الاستقبال والإقفال الليلي وملخص الإعداد قبل الإنشاء.',
    checkinLabel: 'وقت تسجيل الوصول',
    checkoutLabel: 'وقت المغادرة',
    nightAuditLabel: 'ساعة الإقفال الليلي',
    noPostLabel: 'سياسة منع الترحيل للنقد بدون تسبيق',
    noPostDesc: 'تمنع ترحيل المصاريف للغرفة تلقائياً للنزلاء الدافعين نقداً دون ضمان.',
    summaryHeading: 'ملخص الإطلاق',
    studioTitle: 'استوديو الرسوم المباشر',
    studioSubtitle: 'إسقاطات فورية تتحدث مع كل تعديل',
    studioRooms: 'الغرف',
    studioFloors: 'الطوابق',
    studioAvgRate: 'متوسط السعر',
    studioDonutTitle: 'توزيع الغرف حسب الفئة',
    studioFloorBarsTitle: 'السعة والعائد اليومي المحتمل لكل طابق',
    studioSimTitle: 'محاكي الإشغال الشهري',
    studioProjectedCa: 'العائد الشهري المتوقع',
    studioEstRevpar: 'RevPAR التقديري',
    studioGridTitle: 'المخطط المعماري حسب الطابق',
    studioMultiTitle: 'المقارنة الفورية للمجموعة',
    colCode: 'الرمز',
    colCategoryName: 'اسم الفئة',
    colRateDa: 'السعر (دج)',
    colFloor: 'الطابق',
    colFrom: 'من رقم',
    colTo: 'إلى رقم',
    colCategory: 'الفئة',
    floorPrefix: 'الطابق',
    roomsShort: 'غرفة',
    catsShort: 'فئة',
    perDayUnit: '/يوم',
    colHotelShort: 'الفندق',
    colRevMonth: 'العائد/شهر',
    propertyTypes: {
      URBAN_BUSINESS: 'فندق حضري / أعمال',
      RESORT: 'منتجع / ساحلي',
      BOUTIQUE: 'فندق بوتيك',
      APARTHOTEL: 'شقق فندقية',
      RESIDENCE: 'إقامة فندقية',
    },
    services: {
      breakfast: { label: 'فطور الصباح', desc: 'بوفيه الصباح وخطط BB' },
      restaurant: { label: 'المطعم', desc: 'قاعة الطعام وخدمة الغرف' },
      conference: { label: 'القاعات والمؤتمرات', desc: 'الندوات والاجتماعات' },
      laundry: { label: 'المغسلة والمقتصدية', desc: 'تنظيف الملابس والتموين' },
    },
  },
};
