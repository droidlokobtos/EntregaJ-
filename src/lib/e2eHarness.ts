import {
  CityInterestLead,
  Courier,
  PlatformCity,
  PlatformGlobalConfig,
  Store,
  StorePermissions,
  UserMembership,
  UserProfile,
} from '../types/domain';

export interface E2ESessionOverride {
  uid: string;
  email?: string;
  displayName: string;
  isMaster?: boolean;
  profile?: Partial<UserProfile>;
  memberships?: UserMembership[];
  activeStore?: Store | null;
  activePermissions?: StorePermissions | null;
  courierProfile?: Courier | null;
  viewMode?: 'customer' | 'staff';
}

export interface E2EDataFixture {
  stores?: Store[];
  cities?: PlatformCity[];
  cityInterestLeads?: CityInterestLead[];
  platformConfig?: PlatformGlobalConfig;
}

const SESSION_KEY = '__entregaja_e2e_session__';
const DATA_KEY = '__entregaja_e2e_data__';

/**
 * Strictly DEV-only test harness for Playwright E2E verification.
 * Vite replaces `import.meta.env.DEV` with `false` in production builds,
 * tree-shaking all of this code out of production bundles.
 */
export function getDevE2ESession(): E2ESessionOverride | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  try {
    const winVal = (window as unknown as Record<string, unknown>).__ENTREGAJA_E2E_SESSION__;
    if (winVal && typeof winVal === 'object') {
      return winVal as E2ESessionOverride;
    }
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as E2ESessionOverride;
  } catch {
    return null;
  }
}

export function getDevE2EData(): E2EDataFixture | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  try {
    const winVal = (window as unknown as Record<string, unknown>).__ENTREGAJA_E2E_DATA__;
    if (winVal && typeof winVal === 'object') {
      return winVal as E2EDataFixture;
    }
    const raw = window.sessionStorage.getItem(DATA_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as E2EDataFixture;
  } catch {
    return null;
  }
}
