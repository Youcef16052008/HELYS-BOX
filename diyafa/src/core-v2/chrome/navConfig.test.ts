import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getNavForRole,
  getOperationalNavForRole,
  getTabForShortcutDigit,
  NAV_CONFIG,
  resolveAllowedTab,
} from './navConfig.ts';

describe('navConfig RBAC filtering and shortcuts', () => {
  it('assigns unique shortcut numbers 1..8 across all modules', () => {
    const nums = NAV_CONFIG.map((i) => i.shortcutNumber);
    assert.deepEqual(nums, [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('filters navigation strictly for HOUSEKEEPING (only housekeeping + settings, never dashboard)', () => {
    const ids = getNavForRole('HOUSEKEEPING').map((i) => i.id);
    assert.deepEqual(ids, ['housekeeping', 'settings']);
    assert.deepEqual(
      getOperationalNavForRole('HOUSEKEEPING').map((i) => i.id),
      ['housekeeping']
    );
    assert.equal(resolveAllowedTab('HOUSEKEEPING', 'dashboard'), 'housekeeping');
    assert.equal(resolveAllowedTab('HOUSEKEEPING', 'nightaudit'), 'housekeeping');
    assert.equal(resolveAllowedTab('HOUSEKEEPING', 'settings'), 'settings');
  });

  it('filters navigation strictly for RECEPTION (dashboard ops + front desk + nightaudit, no executive reports)', () => {
    const ids = getNavForRole('RECEPTION').map((i) => i.id);
    assert.deepEqual(ids, ['dashboard', 'frontdesk', 'reservations', 'folio', 'housekeeping', 'nightaudit', 'settings']);
    assert.equal(resolveAllowedTab('RECEPTION', 'reports'), 'dashboard');
    assert.equal(resolveAllowedTab('RECEPTION', 'nightaudit'), 'nightaudit');
    assert.equal(getTabForShortcutDigit('RECEPTION', 1), 'dashboard');
    assert.equal(getTabForShortcutDigit('RECEPTION', 8), 'settings');
  });

  it('filters navigation strictly for AUDITOR (dashboard, folio, nightaudit, reports, settings)', () => {
    const ids = getNavForRole('AUDITOR').map((i) => i.id);
    assert.deepEqual(ids, ['dashboard', 'folio', 'nightaudit', 'reports', 'settings']);
    assert.equal(resolveAllowedTab('AUDITOR', 'frontdesk'), 'dashboard');
  });

  it('grants all 8 modules to ADMIN and MANAGER', () => {
    assert.equal(getNavForRole('ADMIN').length, 8);
    assert.equal(getNavForRole('MANAGER').length, 8);
  });
});
