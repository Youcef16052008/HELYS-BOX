/**
 * Registre pur des feature flags réglementaires par hôtel (ID-490).
 * Aucune dépendance Node/SQLite : réutilisable côté domaine, API et tests.
 */

export type RegulatoryFlagKey =
  | 'plf2027_stamp_cap_10000'
  | 'plf2027_unclassified_50da'
  | 'no_alcohol_lock'
  | 'strict_companion_police'
  | 'require_guest_min_age';

export interface RegulatoryFlagDefinition {
  readonly key: RegulatoryFlagKey;
  readonly defaultEnabled: boolean;
  readonly defaultEffectiveFrom: string | null;
  readonly defaultConfig: Readonly<Record<string, unknown>>;
  readonly labelFr: string;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly descriptionFr: string;
}

export interface PropertyFlagState {
  readonly key: RegulatoryFlagKey;
  readonly enabled: boolean;
  readonly effectiveFrom: string | null;
  readonly config: Readonly<Record<string, unknown>>;
  readonly updatedBy: number | null;
  readonly updatedAt: string | null;
}

export type PropertyFlagMap = Readonly<Record<RegulatoryFlagKey, PropertyFlagState>>;

export const PLF2027_STAMP_CAP_MINOR = 1_000_000; // 10 000 DA en centimes
export const PLF2027_UNCLASSIFIED_RATE_MINOR = 5_000; // 50 DA / adulte / nuit

export const REGULATORY_FLAG_DEFINITIONS: readonly RegulatoryFlagDefinition[] = [
  {
    key: 'plf2027_stamp_cap_10000',
    defaultEnabled: false,
    defaultEffectiveFrom: '2027-01-01',
    defaultConfig: { capMinor: PLF2027_STAMP_CAP_MINOR },
    labelFr: 'Plafond timbre espèces 10 000 DA (PLF 2027)',
    labelEn: 'Cash stamp duty cap 10,000 DZD (PLF 2027)',
    labelAr: 'سقف طابع الدفع النقدي 10,000 دج (قانون المالية 2027)',
    descriptionFr: 'Plafonne le droit de timbre espèces à 10 000 DA lorsque la date métier >= effective_from.',
  },
  {
    key: 'plf2027_unclassified_50da',
    defaultEnabled: false,
    defaultEffectiveFrom: '2027-01-01',
    defaultConfig: { rateMinor: PLF2027_UNCLASSIFIED_RATE_MINOR },
    labelFr: 'Taxe séjour 0★ à 50 DA/nuit (PLF 2027)',
    labelEn: 'Unclassified 0★ tourist tax 50 DZD/night (PLF 2027)',
    labelAr: 'رسم الإقامة للمؤسسات غير المصنفة 50 دج/ليلة',
    descriptionFr: 'Autorise le taux de 50 DA/adulte/nuit pour les établissements non classés (0★).',
  },
  {
    key: 'no_alcohol_lock',
    defaultEnabled: true,
    defaultEffectiveFrom: null,
    defaultConfig: {},
    labelFr: 'Verrou strict sans alcool',
    labelEn: 'Strict no-alcohol lock',
    labelAr: 'قفل صارم لمنع الكحول',
    descriptionFr: 'Interdit la création ou l’imputation d’articles alcoolisés.',
  },
  {
    key: 'strict_companion_police',
    defaultEnabled: false,
    defaultEffectiveFrom: null,
    defaultConfig: {},
    labelFr: 'Contrôle strict accompagnants police 24h',
    labelEn: 'Strict police companion check',
    labelAr: 'فحص صارم للمرافقين (بطاقة الشرطة 24 ساعة)',
    descriptionFr: 'Alerte ou bloque le check-in si le nombre d’accompagnants déclarés < adultes.',
  },
  {
    key: 'require_guest_min_age',
    defaultEnabled: false,
    defaultEffectiveFrom: null,
    defaultConfig: { minAge: 19 },
    labelFr: 'Âge minimum client obligatoire',
    labelEn: 'Minimum guest age requirement',
    labelAr: 'الحد الأدنى لسن النزيل',
    descriptionFr: 'Vérifie l’âge minimum légal du client principal à l’enregistrement.',
  },
];

export const REGULATORY_FLAG_KEYS: readonly RegulatoryFlagKey[] = REGULATORY_FLAG_DEFINITIONS.map(
  (d) => d.key
);

const FLAG_DEF_MAP = new Map<string, RegulatoryFlagDefinition>(
  REGULATORY_FLAG_DEFINITIONS.map((d) => [d.key, d])
);

export function isRegulatoryFlagKey(raw: string): raw is RegulatoryFlagKey {
  return FLAG_DEF_MAP.has(raw);
}

export function getDefaultFlagState(key: RegulatoryFlagKey): PropertyFlagState {
  const def = FLAG_DEF_MAP.get(key)!;
  return {
    key: def.key,
    enabled: def.defaultEnabled,
    effectiveFrom: def.defaultEffectiveFrom,
    config: { ...def.defaultConfig },
    updatedBy: null,
    updatedAt: null,
  };
}

export function buildDefaultFlagMap(): Record<RegulatoryFlagKey, PropertyFlagState> {
  const map = {} as Record<RegulatoryFlagKey, PropertyFlagState>;
  for (const def of REGULATORY_FLAG_DEFINITIONS) {
    map[def.key] = getDefaultFlagState(def.key);
  }
  return map;
}

/**
 * Un flag est actif pour une `businessDate` donnée uniquement si `enabled === true`
 * et (`effectiveFrom` est null ou `businessDate >= effectiveFrom`).
 */
export function isFlagEffectiveOnDate(
  flag: Pick<PropertyFlagState, 'enabled' | 'effectiveFrom'> | undefined,
  businessDate?: string
): boolean {
  if (!flag || !flag.enabled) return false;
  if (!flag.effectiveFrom) return true;
  if (!businessDate) return false;
  return businessDate >= flag.effectiveFrom;
}

export interface FiscalActiveFlags {
  readonly stampCap10000Minor?: number | null;
  readonly allowUnclassified50Da?: boolean;
}

export function extractFiscalActiveFlags(
  flags: Partial<PropertyFlagMap> | undefined,
  businessDate?: string
): FiscalActiveFlags {
  if (!flags) return {};
  const stampFlag = flags.plf2027_stamp_cap_10000;
  const unclassFlag = flags.plf2027_unclassified_50da;
  const stampActive = isFlagEffectiveOnDate(stampFlag, businessDate);
  const rawCap = stampFlag?.config?.capMinor;
  const capMinor =
    typeof rawCap === 'number' && Number.isInteger(rawCap) && rawCap > 0
      ? rawCap
      : PLF2027_STAMP_CAP_MINOR;
  return {
    stampCap10000Minor: stampActive ? capMinor : null,
    allowUnclassified50Da: isFlagEffectiveOnDate(unclassFlag, businessDate),
  };
}
