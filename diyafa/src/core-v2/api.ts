export type UserRole = 'ADMIN' | 'MANAGER' | 'RECEPTION' | 'HOUSEKEEPING' | 'AUDITOR';
export type PropertyStructureMode = 'SINGLE' | 'MULTI';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
}

export interface HotelState {
  hotelName: string;
  currencyCode: string;
  currentBusinessDate: string;
  structureMode?: PropertyStructureMode;
  onboardingPending?: boolean;
  taxRegime?: 'REEL' | 'IFU';
  touristTaxMinor?: number;
}

export interface DeskOperator {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  slot: 'morning' | 'night' | 'manager' | 'desk';
}

export interface AuthSessionResponse {
  token?: string;
  user: AuthUser;
  hotelState?: HotelState;
  onboarding?: {
    pending: boolean;
    structureMode: PropertyStructureMode;
    hotelName: string;
  };
}

export interface PropertySummary {
  id: number;
  code?: string;
  name: string;
  wilaya?: string;
  city: string;
  stars: number;
  isActive: boolean;
  roomsCount?: number;
}

export interface OrganizationProperties {
  structureMode: PropertyStructureMode;
  activePropertyId: number;
  properties: PropertySummary[];
}

export interface CashierShiftSummary {
  id: number;
  openedAt: string;
  businessDate: string;
}

export interface BootstrapPayload {
  sandboxMode?: boolean;
  hotelState: HotelState;
  organization?: OrganizationProperties;
  activeCashierShift?: CashierShiftSummary | null;
  roomTypes: Array<{
    id: number;
    code: string;
    name: string;
    maxAdults: number;
    maxChildren: number;
    baseRateMinor: number;
  }>;
  rooms: Array<{
    id: number;
    roomNumber: string;
    roomTypeId: number;
    roomTypeCode: string;
    floor: string | null;
    hkStatus: 'DIRTY' | 'PICKUP' | 'CLEAN' | 'INSPECTED';
    foStatus: 'VACANT' | 'OCCUPIED';
  }>;
  ratePlans: Array<{ id: number; code: string; name: string; includesBreakfast: boolean }>;
  transactionCodes: Array<{
    id: number;
    code: string;
    label: string;
    category: string;
    defaultTaxBps: number;
    isSystemOnly: boolean;
  }>;
  profiles: Array<{
    id: number;
    profileType: string;
    lastName: string;
    firstName: string | null;
    phone: string | null;
    vipLevel: string;
    directBillEnabled: boolean;
    arAccountNo: string | null;
  }>;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Strictly in-memory session token & active property context (never persisted to localStorage)
let inMemoryAuthToken: string | null = null;
let inMemoryPropertyId: number | null = null;

export function setInMemoryAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function setInMemoryPropertyId(propertyId: number | null): void {
  inMemoryPropertyId = propertyId;
}

export async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'HELYS-Core',
    ...((options?.headers as Record<string, string> | undefined) ?? {}),
  };
  if (inMemoryAuthToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  if (inMemoryPropertyId !== null && !headers['X-Property-Id'] && !headers['x-property-id']) {
    headers['X-Property-Id'] = String(inMemoryPropertyId);
  }

  const res = await fetch(`/api/v2${path}`, {
    credentials: 'include',
    ...options,
    headers,
  });

  if (!res.ok) {
    let errBody: { error?: string; message?: string } = {};
    try {
      errBody = (await res.json()) as { error?: string; message?: string };
    } catch {
      errBody = { message: res.statusText };
    }
    throw new ApiError(res.status, errBody.error ?? 'API_ERROR', errBody.message ?? `Erreur HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function apiDownloadFile(path: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'HELYS-Core',
  };
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  if (inMemoryPropertyId !== null) {
    headers['X-Property-Id'] = String(inMemoryPropertyId);
  }

  const res = await fetch(`/api/v2${path}`, {
    credentials: 'include',
    headers,
  });

  if (!res.ok) {
    let message = `Erreur HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { message?: string };
      if (errBody.message) message = errBody.message;
    } catch {
      // Keep HTTP status fallback
    }
    throw new ApiError(res.status, 'DOWNLOAD_ERROR', message);
  }

  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatDzd(minor: number | null | undefined, currency = 'DZD'): string {
  if (minor === null || minor === undefined) return '—';
  const major = minor / 100;
  return `${major.toLocaleString('fr-DZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

export function addDaysIso(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function makeIdempotencyKey(prefix: string): string {
  const uid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uid}`;
}
