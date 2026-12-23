import { sanitizePlainText } from './security.js';

export const MAX_SEARCH_QUERY_LENGTH = 120;
const RECENT_SEARCHES_KEY = 'luxe_store_recent_searches';
const MAX_RECENT_SEARCHES = 5;

/**
 * Normalize and bound user search input cleanly without regex compilation.
 */
export function sanitizeSearchQuery(raw) {
  return sanitizePlainText(raw, MAX_SEARCH_QUERY_LENGTH);
}

/**
 * Split a sanitized query into unique lowercase search tokens (capped at 8 terms).
 */
export function tokenizeSearchQuery(raw) {
  const clean = sanitizeSearchQuery(raw).toLowerCase();
  if (!clean) return [];
  const rawTokens = clean.split(' ').filter(Boolean);
  return Array.from(new Set(rawTokens)).slice(0, 8);
}

function getSearchFields(product) {
  const title = String(product?.title || product?.name || '').toLowerCase();
  const brand = String(product?.brand || '').toLowerCase();
  const category = String(product?.category || '').toLowerCase();
  const sku = String(product?.sku || '').toLowerCase();
  const shortDescription = String(product?.shortDescription || '').toLowerCase();
  const description = String(product?.description || '').toLowerCase();
  const specs = Array.isArray(product?.specs)
    ? product.specs.join(' ').toLowerCase()
    : '';
  const combined = `${title} ${brand} ${category} ${sku} ${shortDescription} ${specs} ${description}`;
  return {
    title,
    brand,
    category,
    sku,
    shortDescription,
    description,
    specs,
    combined,
  };
}

/**
 * Score how well a product matches a query. Returns 0 when it does not match all tokens.
 */
export function scoreProductMatch(product, rawQuery) {
  const cleanLower = sanitizeSearchQuery(rawQuery).toLowerCase();
  if (!cleanLower) return 1;

  const tokens = tokenizeSearchQuery(cleanLower);
  if (tokens.length === 0) return 1;

  const fields = getSearchFields(product);

  for (const token of tokens) {
    if (!fields.combined.includes(token)) {
      return 0;
    }
  }

  let score = 10;

  if (fields.sku === cleanLower || fields.title === cleanLower) {
    score += 120;
  } else if (fields.title.startsWith(cleanLower)) {
    score += 75;
  } else if (fields.title.includes(cleanLower)) {
    score += 48;
  }

  if (fields.brand === cleanLower) {
    score += 55;
  } else if (fields.brand.startsWith(cleanLower)) {
    score += 35;
  } else if (fields.brand.includes(cleanLower)) {
    score += 22;
  }

  if (fields.category.includes(cleanLower)) {
    score += 24;
  }

  for (const token of tokens) {
    if (fields.title.startsWith(token) || fields.title.includes(` ${token}`)) {
      score += 20;
    } else if (fields.title.includes(token)) {
      score += 14;
    }
    if (fields.brand.includes(token)) score += 12;
    if (fields.sku.includes(token)) score += 12;
    if (fields.category.includes(token)) score += 8;
    if (fields.shortDescription.includes(token)) score += 6;
    if (fields.specs.includes(token)) score += 5;
    if (fields.description.includes(token)) score += 3;
  }

  return score;
}

export function matchesProductSearch(product, rawQuery) {
  return scoreProductMatch(product, rawQuery) > 0;
}

export function searchCatalogProducts(products = [], rawQuery = '', { limit = null } = {}) {
  const list = Array.isArray(products) ? products : [];
  const clean = sanitizeSearchQuery(rawQuery);
  if (!clean) {
    return typeof limit === 'number' && limit > 0 ? list.slice(0, limit) : list;
  }

  const scored = [];
  for (let i = 0; i < list.length; i++) {
    const product = list[i];
    const score = scoreProductMatch(product, clean);
    if (score > 0) {
      scored.push({ product, score, index: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const results = scored.map((entry) => entry.product);
  return typeof limit === 'number' && limit > 0 ? results.slice(0, limit) : results;
}

export function readRecentSearches() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeSearchQuery(item))
      .filter((item) => item.length >= 2)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

export function saveRecentSearch(rawQuery) {
  if (typeof window === 'undefined') return [];
  const clean = sanitizeSearchQuery(rawQuery);
  if (clean.length < 2) return readRecentSearches();
  const existing = readRecentSearches();
  const lower = clean.toLowerCase();
  const next = [clean, ...existing.filter((item) => item.toLowerCase() !== lower)].slice(
    0,
    MAX_RECENT_SEARCHES
  );
  try {
    window.sessionStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
  return next;
}

export function clearRecentSearches() {
  if (typeof window === 'undefined') return [];
  try {
    window.sessionStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage restrictions
  }
  return [];
}
