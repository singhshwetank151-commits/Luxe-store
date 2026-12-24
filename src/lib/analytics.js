import { isSupabaseConfigured, supabase } from './supabase.js';
import {
  VISITOR_COOKIE_NAME,
  getCookie,
  isAnalyticsTrackingPermitted,
  readCookieConsent,
  setCookie,
} from './cookies.js';
import { parseUserAgentDetails } from './trackingSummary.js';

export { parseUserAgentDetails };

const VISITOR_STORAGE_KEY = 'luxe_visitor_id_v1';
const SESSION_STORAGE_KEY = 'luxe_session_id_v1';
const ATTRIBUTION_STORAGE_KEY = 'luxe_attribution_v1';
const GEO_STORAGE_KEY = 'luxe_geo_v1';
const DEDUPE_WINDOW_MS = 10000;

let memoryVisitorId = '';
let memorySessionId = '';
let memoryAttribution = null;
let memoryGeo = null;
let pendingGeoPromise = null;
let isAdminSession = false;
const recentEventMap = new Map();
let linkedUserId = '';

export function setTrackingAdminMode(isAdmin) {
  isAdminSession = Boolean(isAdmin);
}

function generateRandomId(prefix) {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(10);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${prefix}_${hex}`;
    }
  } catch {
    // Fallback below
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
}

export function getOrCreateVisitorId() {
  if (memoryVisitorId) return memoryVisitorId;
  const allowAnalyticsCookie = Boolean(readCookieConsent()?.analytics);
  try {
    const cookieVal = getCookie(VISITOR_COOKIE_NAME);
    const localVal = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    const existing = cookieVal || localVal;
    if (existing && /^v_[a-z0-9]{8,40}$/i.test(existing)) {
      memoryVisitorId = existing;
      if (allowAnalyticsCookie && !cookieVal) {
        setCookie(VISITOR_COOKIE_NAME, existing, { days: 180 });
      }
      return existing;
    }
    const created = generateRandomId('v');
    window.localStorage.setItem(VISITOR_STORAGE_KEY, created);
    if (allowAnalyticsCookie) {
      setCookie(VISITOR_COOKIE_NAME, created, { days: 180 });
    }
    memoryVisitorId = created;
    return created;
  } catch {
    memoryVisitorId = generateRandomId('v');
    return memoryVisitorId;
  }
}

export function getOrCreateSessionId() {
  if (memorySessionId) return memorySessionId;
  try {
    const existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^s_[a-z0-9]{8,40}$/i.test(existing)) {
      memorySessionId = existing;
      return existing;
    }
    const created = generateRandomId('s');
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, created);
    memorySessionId = created;
    return created;
  } catch {
    memorySessionId = generateRandomId('s');
    return memorySessionId;
  }
}

export function detectDeviceType() {
  if (typeof window === 'undefined') return 'desktop';
  const w = window.innerWidth || 1200;
  if (w <= 767) return 'mobile';
  if (w <= 1024) return 'tablet';
  return 'desktop';
}

function sanitizeTrackingToken(value, maxLen = 80) {
  return String(value || '')
    .replace(/[\r\n\t<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function getSafeReferrerHost() {
  try {
    if (typeof document === 'undefined' || !document.referrer) return 'direct';
    const refUrl = new URL(document.referrer);
    if (typeof window !== 'undefined' && refUrl.hostname === window.location.hostname) {
      return 'internal';
    }
    return refUrl.hostname.replace(/^www\./i, '').slice(0, 120) || 'direct';
  } catch {
    return 'direct';
  }
}

export function getSessionAttribution() {
  if (memoryAttribution) return memoryAttribution;

  const refHost = getSafeReferrerHost();
  let utmSource = '';
  let utmMedium = '';
  let utmCampaign = '';

  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search || '');
      utmSource = sanitizeTrackingToken(params.get('utm_source'), 80);
      utmMedium = sanitizeTrackingToken(params.get('utm_medium'), 80);
      utmCampaign = sanitizeTrackingToken(params.get('utm_campaign'), 120);
      if (!utmSource && params.get('fbclid')) utmSource = 'facebook';
      if (!utmSource && params.get('gclid')) utmSource = 'google_ads';
      if (!utmSource && params.get('igshid')) utmSource = 'instagram';
    }
  } catch {
    // Ignore URL parsing issues
  }

  let saved = null;
  try {
    const raw = window.sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }

  const resolvedEntryReferrer =
    saved?.entryReferrer && saved.entryReferrer !== 'internal'
      ? saved.entryReferrer
      : refHost && refHost !== 'internal'
        ? refHost
        : saved?.entryReferrer || 'direct';

  const attribution = {
    entryReferrer: sanitizeTrackingToken(resolvedEntryReferrer, 120) || 'direct',
    utmSource: utmSource || sanitizeTrackingToken(saved?.utmSource, 80),
    utmMedium: utmMedium || sanitizeTrackingToken(saved?.utmMedium, 80),
    utmCampaign: utmCampaign || sanitizeTrackingToken(saved?.utmCampaign, 120),
  };

  try {
    window.sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(attribution));
  } catch {
    // Ignore storage issues
  }

  memoryAttribution = attribution;
  return attribution;
}

export function detectEnvironment() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      deviceType: 'desktop',
      osName: 'Other',
      browserName: 'Other',
      screenSize: '',
      timezoneName: '',
      languageCode: '',
    };
  }
  const { osName, browserName } = parseUserAgentDetails(navigator.userAgent);
  const screenSize =
    window.innerWidth && window.innerHeight
      ? `${Math.round(window.innerWidth)}x${Math.round(window.innerHeight)}`
      : '';
  let timezoneName = '';
  try {
    timezoneName = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    timezoneName = '';
  }
  const languageCode = sanitizeTrackingToken(navigator.language || '', 24);
  return {
    deviceType: detectDeviceType(),
    osName,
    browserName,
    screenSize,
    timezoneName: sanitizeTrackingToken(timezoneName, 64),
    languageCode,
  };
}

function sanitizeMetadata(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  const clean = {};
  const entries = Object.entries(meta).slice(0, 12);
  for (const [k, v] of entries) {
    const key = sanitizeTrackingToken(k, 40);
    if (!key) continue;
    if (typeof v === 'number' && Number.isFinite(v)) {
      clean[key] = v;
    } else if (typeof v === 'boolean') {
      clean[key] = v;
    } else if (typeof v === 'string' && v.trim()) {
      clean[key] = sanitizeTrackingToken(v, 140);
    }
  }
  return clean;
}

async function resolveVisitorGeo() {
  if (memoryGeo) return memoryGeo;

  try {
    const raw = window.sessionStorage.getItem(GEO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && ('city' in parsed || 'country' in parsed)) {
        memoryGeo = {
          city: sanitizeTrackingToken(parsed.city, 80),
          region: sanitizeTrackingToken(parsed.region, 80),
          country: sanitizeTrackingToken(parsed.country, 80),
        };
        return memoryGeo;
      }
    }
  } catch {
    // Ignore restricted sessionStorage
  }

  if (!isSupabaseConfigured || !supabase || isAdminSession) {
    return { city: '', region: '', country: '' };
  }

  if (!pendingGeoPromise) {
    pendingGeoPromise = (async () => {
      try {
        const timeout = new Promise((resolve) =>
          window.setTimeout(() => resolve({ data: null }), 2600)
        );
        const { data } = await Promise.race([
          supabase.functions.invoke('visitor-geo'),
          timeout,
        ]);
        const resolved = {
          city: sanitizeTrackingToken(data?.city, 80),
          region: sanitizeTrackingToken(data?.region, 80),
          country: sanitizeTrackingToken(data?.country, 80),
        };
        memoryGeo = resolved;
        if (resolved.city || resolved.country) {
          try {
            window.sessionStorage.setItem(GEO_STORAGE_KEY, JSON.stringify(resolved));
          } catch {
            // Ignore storage errors
          }
        }
        return resolved;
      } catch {
        memoryGeo = { city: '', region: '', country: '' };
        return memoryGeo;
      } finally {
        pendingGeoPromise = null;
      }
    })();
  }

  return pendingGeoPromise;
}

async function sendTrackingRpc({
  targetId,
  slug,
  title,
  price = null,
  eventType = 'product_view',
  metadata = {},
  dedupeMs = DEDUPE_WINDOW_MS,
}) {
  if (
    !isSupabaseConfigured ||
    !supabase ||
    isAdminSession ||
    !targetId ||
    !isAnalyticsTrackingPermitted()
  ) {
    return null;
  }

  const dedupeKey = `${eventType}:${targetId}`;
  const now = Date.now();
  const prevTs = recentEventMap.get(dedupeKey) || 0;
  if (now - prevTs < dedupeMs) {
    return null;
  }
  recentEventMap.set(dedupeKey, now);

  const visitorId = getOrCreateVisitorId();
  const sessionId = getOrCreateSessionId();
  const env = detectEnvironment();
  const attr = getSessionAttribution();
  const currentReferrer = getSafeReferrerHost();
  const geo = await resolveVisitorGeo();

  try {
    const { data, error } = await supabase.rpc('record_product_view', {
      p_visitor_id: visitorId,
      p_product_id: String(targetId).slice(0, 120),
      p_product_slug: String(slug || targetId).slice(0, 120),
      p_product_title: String(title || 'Untitled').slice(0, 140),
      p_product_price: price !== null && Number.isFinite(Number(price)) ? Number(price) : null,
      p_event_type: eventType,
      p_device_type: env.deviceType,
      p_referrer_host: currentReferrer,
      p_page_path: typeof window !== 'undefined' ? window.location.pathname.slice(0, 200) : '/',
      p_session_id: sessionId,
      p_os_name: env.osName,
      p_browser_name: env.browserName,
      p_screen_size: env.screenSize,
      p_timezone_name: env.timezoneName,
      p_language_code: env.languageCode,
      p_utm_source: attr.utmSource || null,
      p_utm_medium: attr.utmMedium || null,
      p_utm_campaign: attr.utmCampaign || null,
      p_entry_referrer: attr.entryReferrer || currentReferrer,
      p_metadata: sanitizeMetadata(metadata),
      p_city: geo.city || null,
      p_region: geo.region || null,
      p_country: geo.country || null,
    });
    if (error) return null;
    return typeof data === 'string' ? data : null;
  } catch {
    return null;
  }
}

export async function syncShopperCartToServer(cartItems = []) {
  if (!isSupabaseConfigured || !supabase || isAdminSession) return;
  const visitorId = getOrCreateVisitorId();
  const geo = await resolveVisitorGeo();
  const payload = (Array.isArray(cartItems) ? cartItems : []).slice(0, 25).map((item) => ({
    productId: String(item.productId || '').slice(0, 64),
    variantId: String(item.variantId || '').slice(0, 60),
    variantLabel: String(item.variantLabel || '').slice(0, 60),
    title: String(item.title || 'Product').slice(0, 120),
    price: Number(item.price) || 0,
    image: String(item.image || '').slice(0, 400),
    quantity: Math.max(1, Math.min(50, Number(item.quantity) || 1)),
  }));

  try {
    await supabase.rpc('sync_shopper_cart', {
      p_visitor_id: visitorId,
      p_items: payload,
      p_city: geo.city || null,
      p_region: geo.region || null,
      p_country: geo.country || null,
    });
  } catch {
    // Non-fatal cart sync
  }
}

/**
 * Records a product interaction event ('product_view' | 'lookbook_focus' | 'add_to_cart' | 'checkout_start' | 'media_interact')
 * via Supabase RPC and returns the created view UUID (for dwell-time updates) or null.
 */
export async function trackProductEvent(product, eventType = 'product_view', metadata = {}) {
  if (!product) return null;
  const productId = String(product.dbId || product.id || product.productId || '').trim();
  if (!productId) return null;

  return sendTrackingRpc({
    targetId: productId,
    slug: product.slug || productId,
    title: product.title || product.name || 'Untitled Product',
    price: product.price ?? null,
    eventType,
    metadata: {
      category: product.category || '',
      brand: product.brand || '',
      ...metadata,
    },
    dedupeMs: eventType === 'media_interact' ? 2000 : DEDUPE_WINDOW_MS,
  });
}

/**
 * Records non-product shopper journey milestones: 'page_view', 'filter_change', 'support_click', 'order_submitted'.
 */
export async function trackJourneyEvent(
  eventType,
  label,
  targetToken,
  metadata = {},
  dedupeMs = DEDUPE_WINDOW_MS
) {
  const token = String(targetToken || label || eventType || '').trim();
  if (!token) return null;
  return sendTrackingRpc({
    targetId: token,
    slug: token,
    title: label || token,
    price: null,
    eventType,
    metadata,
    dedupeMs,
  });
}

const ROUTE_TITLES = {
  home: 'Home Showcase',
  categories: 'Categories Directory',
  collection: 'Collection Catalog',
  cart: 'Shopping Bag',
  checkout: 'Checkout Page',
  signin: 'Sign In Page',
  profile: 'Client Profile',
  account: 'Client Account',
};

export async function trackPageView(routeView) {
  if (!routeView || routeView === 'admin' || routeView === 'product') return null;
  const title = ROUTE_TITLES[routeView] || `Page: ${routeView}`;
  return trackJourneyEvent(
    'page_view',
    title,
    `page:${routeView}`,
    { route: routeView },
    6000
  );
}

/**
 * Updates visible dwell time (seconds) for an active view row.
 */
export async function flushProductViewDuration(viewId, durationSeconds) {
  if (!isSupabaseConfigured || !supabase || isAdminSession || !viewId) return;
  const rounded = Math.max(0, Math.min(3600, Math.round(Number(durationSeconds) || 0)));
  if (rounded < 1) return;

  const visitorId = getOrCreateVisitorId();
  try {
    await supabase.rpc('update_product_view_duration', {
      p_view_id: viewId,
      p_visitor_id: visitorId,
      p_duration_seconds: rounded,
    });
  } catch {
    // Non-fatal
  }
}

/**
 * Links prior anonymous browser visits to the signed-in user once per session.
 */
export async function linkVisitorToSignedInUser(userId) {
  if (!isSupabaseConfigured || !supabase || isAdminSession || !userId) return;
  if (linkedUserId === userId) return;
  linkedUserId = userId;

  const visitorId = getOrCreateVisitorId();
  try {
    await supabase.rpc('link_visitor_to_current_user', {
      p_visitor_id: visitorId,
    });
  } catch {
    // Non-fatal
  }
}

export async function recordCookieConsentToServer({ analytics = false, marketing = false } = {}) {
  if (!isSupabaseConfigured || !supabase || isAdminSession) return;
  const visitorId = getOrCreateVisitorId();
  let city = '';
  try {
    const raw = window.sessionStorage.getItem(GEO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      city = sanitizeTrackingToken(parsed?.city, 80);
    }
  } catch {
    city = '';
  }

  try {
    await supabase.rpc('record_cookie_consent', {
      p_visitor_id: visitorId,
      p_analytics: Boolean(analytics),
      p_marketing: Boolean(marketing),
      p_consent_version: 'v1',
      p_city: city || null,
    });
  } catch {
    // Non-fatal
  }
}
