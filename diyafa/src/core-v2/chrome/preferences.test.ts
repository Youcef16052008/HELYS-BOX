import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UI_PREFERENCES,
  VALID_PALETTES,
  getDirectionForLocale,
  getScopedMirrorKey,
  normalizeUiPreferences,
  resolveTheme,
} from './preferences.ts';

describe('UI preferences normalization, RTL, and theme resolution', () => {
  it('falls back safely to defaults on unknown or malformed values', () => {
    const res = normalizeUiPreferences({
      layout: 'unknown-shell',
      theme: 'neon',
      colorPalette: 'invalid-palette',
      locale: 'de',
      textSize: 'giant',
      density: 'ultra',
    });
    assert.deepEqual(res, DEFAULT_UI_PREFERENCES);
    assert.equal(res.colorPalette, 'petrol-signature');
  });

  it('preserves all valid layout, theme, colorPalette, locale, textSize, and density values', () => {
    const res = normalizeUiPreferences({
      layout: 'reception-pro',
      theme: 'light',
      colorPalette: 'emerald-alabaster',
      locale: 'ar',
      textSize: 'large',
      density: 'compact',
    });
    assert.deepEqual(res, {
      layout: 'reception-pro',
      theme: 'light',
      colorPalette: 'emerald-alabaster',
      locale: 'ar',
      textSize: 'large',
      density: 'compact',
    });
  });

  it('accepts all 6 brand color palettes without falling back', () => {
    assert.equal(VALID_PALETTES.length, 6);
    for (const palette of VALID_PALETTES) {
      const res = normalizeUiPreferences({ colorPalette: palette });
      assert.equal(res.colorPalette, palette);
    }
  });

  it('maps Arabic to RTL and FR/EN to LTR', () => {
    assert.equal(getDirectionForLocale('ar'), 'rtl');
    assert.equal(getDirectionForLocale('fr'), 'ltr');
    assert.equal(getDirectionForLocale('en'), 'ltr');
  });

  it('resolves system theme based on OS preference', () => {
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('system', false), 'light');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('dark', false), 'dark');
  });

  it('scopes localStorage mirror keys per user and hotel', () => {
    const k1 = getScopedMirrorKey(1, 'Hôtel Le Zianide');
    const k2 = getScopedMirrorKey(2, 'Hôtel Le Zianide');
    assert.notEqual(k1, k2);
    assert.match(k1, /^helys_ui_prefs_u1_/);
  });
});
