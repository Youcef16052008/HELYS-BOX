import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendPinDigit,
  backspacePin,
  computePasswordStrength,
  getStrengthBarColor,
  isValidPin,
  validateLoginInput,
  validateRecoveryEmail,
  validateRegisterInput,
  wrapIndex,
} from './authUtils';

test('computePasswordStrength evaluates 0 to 4 security levels', () => {
  assert.equal(computePasswordStrength(''), 0);
  assert.equal(computePasswordStrength('short'), 0);
  assert.equal(computePasswordStrength('abcdef'), 1);
  assert.equal(computePasswordStrength('abcdefghij'), 2);
  assert.equal(computePasswordStrength('Abcdefgh12'), 3);
  assert.equal(computePasswordStrength('Abcdefgh12!'), 4);
  assert.equal(getStrengthBarColor(4), '#059669');
  assert.equal(getStrengthBarColor(0), '');
});

test('validateLoginInput rejects empty identifier or password', () => {
  assert.equal(validateLoginInput('   ', 'secret'), 'missing_identifier');
  assert.equal(validateLoginInput('manager', ''), 'missing_password');
  assert.equal(validateLoginInput('manager', 'helys2026'), 'ok');
});

test('validateRegisterInput enforces hotel name, email, and 10+ char password', () => {
  assert.equal(validateRegisterInput({ hotelName: 'A', email: 'dir@hotel.dz', password: 'StrongPassword1!' }), 'invalid_hotel');
  assert.equal(validateRegisterInput({ hotelName: 'Hotel El Mansour', email: 'invalid-email', password: 'StrongPassword1!' }), 'invalid_email');
  assert.equal(validateRegisterInput({ hotelName: 'Hotel El Mansour', email: 'dir@hotel.dz', password: 'short' }), 'weak_password');
  assert.equal(validateRegisterInput({ hotelName: 'Hotel El Mansour', email: 'dir@hotel.dz', password: 'StrongPassword1!' }), 'ok');
});

test('PIN helpers enforce strictly 4 numeric digits and clean backspace', () => {
  let pin = '';
  pin = appendPinDigit(pin, '4');
  pin = appendPinDigit(pin, '8');
  pin = appendPinDigit(pin, 'a');
  pin = appendPinDigit(pin, '2');
  pin = appendPinDigit(pin, '9');
  pin = appendPinDigit(pin, '0');
  assert.equal(pin, '4829');
  assert.equal(isValidPin(pin), true);
  assert.equal(backspacePin(pin), '482');
  assert.equal(isValidPin('482'), false);
});

test('validateRecoveryEmail and wrapIndex handle edge cases safely', () => {
  assert.equal(validateRecoveryEmail('direction@hotel.dz'), true);
  assert.equal(validateRecoveryEmail('not-an-email'), false);
  assert.equal(wrapIndex(0, -1, 4), 3);
  assert.equal(wrapIndex(3, 1, 4), 0);
  assert.equal(wrapIndex(1, 1, 3), 2);
});
