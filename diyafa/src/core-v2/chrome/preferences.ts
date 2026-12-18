export type LayoutId =
  | 'classic'
  | 'obsidian-rail'
  | 'executive-topnav'
  | 'floating-dock'
  | 'reception-pro';

export type ThemePreference = 'dark' | 'light' | 'system';
export type ColorPaletteId =
  | 'petrol-signature'
  | 'emerald-alabaster'
  | 'slate-mint'
  | 'graphite-sage'
  | 'pulse-lime'
  | 'monochrome';
export type ResolvedTheme = 'dark' | 'light';
export type LocaleId = 'fr' | 'ar' | 'en';
export type AppLocale = LocaleId;
export type TextSizeId = 'standard' | 'comfort' | 'large';
export type DensityId = 'standard' | 'compact';

export interface UiPreferences {
  readonly layout: LayoutId;
  readonly theme: ThemePreference;
  readonly colorPalette: ColorPaletteId;
  readonly locale: LocaleId;
  readonly textSize: TextSizeId;
  readonly density: DensityId;
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  layout: 'classic',
  theme: 'dark',
  colorPalette: 'petrol-signature',
  locale: 'fr',
  textSize: 'standard',
  density: 'standard',
};

export const ACTIVE_PREFS_MIRROR_KEY = 'helys_ui_prefs_active';

const VALID_LAYOUTS: readonly LayoutId[] = [
  'classic',
  'obsidian-rail',
  'executive-topnav',
  'floating-dock',
  'reception-pro',
];
const VALID_THEMES: readonly ThemePreference[] = ['dark', 'light', 'system'];
export const VALID_PALETTES: readonly ColorPaletteId[] = [
  'petrol-signature',
  'emerald-alabaster',
  'slate-mint',
  'graphite-sage',
  'pulse-lime',
  'monochrome',
];
const VALID_LOCALES: readonly LocaleId[] = ['fr', 'ar', 'en'];
const VALID_TEXT_SIZES: readonly TextSizeId[] = ['standard', 'comfort', 'large'];
const VALID_DENSITIES: readonly DensityId[] = ['standard', 'compact'];

export function normalizeUiPreferences(raw: unknown): UiPreferences {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof UiPreferences, unknown>>;
  return {
    layout: VALID_LAYOUTS.includes(input.layout as LayoutId)
      ? (input.layout as LayoutId)
      : DEFAULT_UI_PREFERENCES.layout,
    theme: VALID_THEMES.includes(input.theme as ThemePreference)
      ? (input.theme as ThemePreference)
      : DEFAULT_UI_PREFERENCES.theme,
    colorPalette: VALID_PALETTES.includes(input.colorPalette as ColorPaletteId)
      ? (input.colorPalette as ColorPaletteId)
      : DEFAULT_UI_PREFERENCES.colorPalette,
    locale: VALID_LOCALES.includes(input.locale as LocaleId)
      ? (input.locale as LocaleId)
      : DEFAULT_UI_PREFERENCES.locale,
    textSize: VALID_TEXT_SIZES.includes(input.textSize as TextSizeId)
      ? (input.textSize as TextSizeId)
      : DEFAULT_UI_PREFERENCES.textSize,
    density: VALID_DENSITIES.includes(input.density as DensityId)
      ? (input.density as DensityId)
      : DEFAULT_UI_PREFERENCES.density,
  };
}

export function resolveTheme(theme: ThemePreference, prefersDark = true): ResolvedTheme {
  if (theme === 'system') return prefersDark ? 'dark' : 'light';
  return theme;
}

export function getDirectionForLocale(locale: LocaleId): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

export function getScopedMirrorKey(userId: number, hotelKey = 'default'): string {
  const safeHotel = hotelKey.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'default';
  return `helys_ui_prefs_u${userId}_${safeHotel}`;
}

export function applyPreferencesToDocument(prefs: UiPreferences): void {
  if (typeof document === 'undefined') return;
  const prefersDark =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true;
  const root = document.documentElement;
  const resolved = resolveTheme(prefs.theme, prefersDark);
  root.dataset.theme = resolved;
  root.dataset.palette = prefs.colorPalette;
  root.dataset.layout = prefs.layout;
  root.dataset.textSize = prefs.textSize;
  root.dataset.density = prefs.density;
  root.lang = prefs.locale;
  root.dir = getDirectionForLocale(prefs.locale);
}

export function resetDocumentForAuth(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.palette;
  delete root.dataset.layout;
  delete root.dataset.textSize;
  delete root.dataset.density;
  root.dir = 'ltr';
  root.lang = 'fr';
}

export function saveUserPreferencesMirror(
  userId: number,
  hotelName: string,
  prefs: UiPreferences
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const serialized = JSON.stringify(prefs);
    window.localStorage.setItem(getScopedMirrorKey(userId, hotelName), serialized);
    window.localStorage.setItem(ACTIVE_PREFS_MIRROR_KEY, serialized);
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function loadUserPreferencesMirror(userId: number, hotelName: string): UiPreferences | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw =
      window.localStorage.getItem(getScopedMirrorKey(userId, hotelName)) ??
      window.localStorage.getItem(ACTIVE_PREFS_MIRROR_KEY);
    if (!raw) return null;
    return normalizeUiPreferences(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearActivePreferencesMirror(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(ACTIVE_PREFS_MIRROR_KEY);
  } catch {
    // Ignore storage errors
  }
}
