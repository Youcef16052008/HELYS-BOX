export type AuthLang = 'fr' | 'en' | 'ar';
export type AuthTheme = 'dark' | 'light';
export type AuthTabId = 'login' | 'register' | 'pin';
export type StructureMode = 'SINGLE' | 'MULTI';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PIN_REGEX = /^\d{4}$/;

export function computePasswordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 10) score += 1;
  if (/[A-Z]/.test(password) && /[0-9]/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password) && password.length >= 10) score += 1;
  return score as 0 | 1 | 2 | 3 | 4;
}

export function getStrengthBarColor(score: number): string {
  switch (score) {
    case 1:
      return '#EF4444';
    case 2:
      return '#F59E0B';
    case 3:
      return '#10B981';
    case 4:
      return '#059669';
    default:
      return '';
  }
}

export function validateLoginInput(identifier: string, password: string): 'ok' | 'missing_identifier' | 'missing_password' {
  if (!identifier.trim()) return 'missing_identifier';
  if (!password) return 'missing_password';
  return 'ok';
}

export function validateRegisterInput(input: {
  hotelName: string;
  email: string;
  password: string;
}): 'ok' | 'invalid_hotel' | 'invalid_email' | 'weak_password' {
  const hotel = input.hotelName.trim();
  if (hotel.length < 2 || hotel.length > 120) return 'invalid_hotel';
  if (!EMAIL_REGEX.test(input.email.trim().toLowerCase())) return 'invalid_email';
  if (input.password.length < 10 || input.password.length > 64) return 'weak_password';
  return 'ok';
}

export function validateRecoveryEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim().toLowerCase());
}

export function appendPinDigit(current: string, digit: string): string {
  if (!/^[0-9]$/.test(digit) || current.length >= 4) return current;
  return `${current}${digit}`;
}

export function backspacePin(current: string): string {
  return current.slice(0, -1);
}

export function isValidPin(pin: string): boolean {
  return PIN_REGEX.test(pin);
}

export function wrapIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return ((current + delta) % total + total) % total;
}
