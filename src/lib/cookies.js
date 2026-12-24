// First-party cookie manager and granular consent engine for Luxe Store

export const COOKIE_CONSENT_NAME = 'luxe_cookie_consent';
export const VISITOR_COOKIE_NAME = 'luxe_visitor_id';
export const LAST_DEPT_COOKIE_NAME = 'luxe_last_dept';
export const PUSH_OPTIN_COOKIE_NAME = 'luxe_push_opted';
export const COOKIE_CONSENT_VERSION = 'v1';
export const COOKIE_CONSENT_EVENT = 'luxe-cookie-consent-changed';
export const OPEN_COOKIE_SETTINGS_EVENT = 'luxe-open-cookie-settings';

const CONSENT_STORAGE_KEY = 'luxe_cookie_consent_v1';

function sanitizeCookieName(name) {
  return String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}

function sanitizeCookieValue(val) {
  return String(val ?? '')
    .replace(/[\r\n\t;]/g, ' ')
    .trim()
    .slice(0, 400);
}

export function getCookie(name, cookieHeader = null) {
  const cleanName = sanitizeCookieName(name);
  if (!cleanName) return '';
  const source =
    typeof cookieHeader === 'string'
      ? cookieHeader
      : typeof document !== 'undefined'
        ? document.cookie || ''
        : '';
  if (!source) return '';

  const prefix = `${cleanName}=`;
  const parts = source.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const rawVal = trimmed.slice(prefix.length);
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return '';
}

export function setCookie(name, value, { days = 180, sameSite = 'Lax' } = {}) {
  const cleanName = sanitizeCookieName(name);
  if (!cleanName || typeof document === 'undefined') return false;

  const cleanVal = sanitizeCookieValue(value);
  const maxAge = Math.max(60, Math.round(Number(days || 180) * 24 * 60 * 60));
  const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const secureFlag = isHttps ? '; Secure' : '';

  document.cookie = `${cleanName}=${encodeURIComponent(cleanVal)}; Path=/; Max-Age=${maxAge}; SameSite=${sameSite}${secureFlag}`;
  return true;
}

export function deleteCookie(name) {
  const cleanName = sanitizeCookieName(name);
  if (!cleanName || typeof document === 'undefined') return;
  const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const secureFlag = isHttps ? '; Secure' : '';
  document.cookie = `${cleanName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${secureFlag}`;
}

export function serializeConsentValue({ analytics = false, marketing = false, updatedAt = '' } = {}) {
  const ts = updatedAt || new Date().toISOString();
  return `${COOKIE_CONSENT_VERSION}|e:1|a:${analytics ? 1 : 0}|m:${marketing ? 1 : 0}|ts:${ts}`;
}

export function parseConsentValue(raw = '') {
  const text = String(raw || '').trim();
  if (!text) return null;

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        return {
          version: String(parsed.version || COOKIE_CONSENT_VERSION),
          essential: true,
          analytics: Boolean(parsed.analytics),
          marketing: Boolean(parsed.marketing),
          updatedAt: String(parsed.updatedAt || ''),
        };
      }
    } catch {
      return null;
    }
  }

  const segments = text.split('|');
  const map = new Map();
  for (const seg of segments.slice(1)) {
    const idx = seg.indexOf(':');
    if (idx > 0) {
      map.set(seg.slice(0, idx), seg.slice(idx + 1));
    }
  }
  if (!map.has('a') && !map.has('m')) return null;

  return {
    version: segments[0] || COOKIE_CONSENT_VERSION,
    essential: true,
    analytics: map.get('a') === '1',
    marketing: map.get('m') === '1',
    updatedAt: map.get('ts') || '',
  };
}

export function readCookieConsent() {
  const fromCookie = parseConsentValue(getCookie(COOKIE_CONSENT_NAME));
  if (fromCookie) return fromCookie;

  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    return parseConsentValue(raw);
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent() {
  const consent = readCookieConsent();
  if (!consent) return false;
  return Boolean(consent.analytics);
}

export function hasMarketingConsent() {
  const consent = readCookieConsent();
  if (!consent) return false;
  return Boolean(consent.marketing);
}

/**
 * Allows tracking by default before an explicit opt-out, and immediately halts
 * non-essential tracking when the user selects "Essential only" / declines analytics.
 */
export function isAnalyticsTrackingPermitted() {
  const consent = readCookieConsent();
  if (!consent) return true;
  return Boolean(consent.analytics);
}

export function saveCookieConsent({ analytics = false, marketing = false } = {}) {
  const state = {
    version: COOKIE_CONSENT_VERSION,
    essential: true,
    analytics: Boolean(analytics),
    marketing: Boolean(marketing),
    updatedAt: new Date().toISOString(),
  };

  setCookie(COOKIE_CONSENT_NAME, serializeConsentValue(state), { days: 180 });
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage restrictions
  }

  if (!state.analytics) {
    deleteCookie(VISITOR_COOKIE_NAME);
    try {
      window.sessionStorage.removeItem('luxe_geo_v1');
      window.sessionStorage.removeItem('luxe_attribution_v1');
    } catch {
      // Ignore
    }
  }

  if (!state.marketing) {
    deleteCookie(LAST_DEPT_COOKIE_NAME);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: state }));
  }
  return state;
}

export function openCookieSettingsModal() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_COOKIE_SETTINGS_EVENT));
  }
}

export function recordLastDepartmentCookie(slug) {
  if (!hasMarketingConsent()) return;
  const clean = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64);
  if (clean && clean !== 'all') {
    setCookie(LAST_DEPT_COOKIE_NAME, clean, { days: 30 });
  }
}
