import { csvEscapeCell } from './security.js';

const PRODUCT_EVENT_TYPES = new Set([
  'product_view',
  'lookbook_focus',
  'add_to_cart',
  'checkout_start',
  'media_interact',
]);

export function formatDurationCompact(totalSeconds) {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins < 60) return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

export function getPersonIdentityKey(row) {
  if (row?.user_id) return `u:${row.user_id}`;
  if (row?.viewer_email) return `e:${String(row.viewer_email).trim().toLowerCase()}`;
  return `v:${row?.visitor_id || 'unknown'}`;
}

export function getShortGuestLabel(visitorId) {
  const clean = String(visitorId || '').replace(/^v_/i, '');
  return `Guest #${(clean.slice(0, 6) || 'anon').toUpperCase()}`;
}

export function parseUserAgentDetails(uaRaw = '') {
  const ua = String(uaRaw || '');
  let osName = 'Other';
  if (/Android/i.test(ua)) osName = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) osName = 'iOS';
  else if (/Windows/i.test(ua)) osName = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) osName = 'macOS';
  else if (/Linux/i.test(ua)) osName = 'Linux';

  let browserName = 'Other';
  if (/Instagram/i.test(ua)) browserName = 'Instagram App';
  else if (/WhatsApp/i.test(ua)) browserName = 'WhatsApp';
  else if (/FBAN|FBAV|FB_IAB/i.test(ua)) browserName = 'Facebook App';
  else if (/EdgA|EdgiOS|Edg\//i.test(ua)) browserName = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browserName = 'Opera';
  else if (/Firefox|FxiOS/i.test(ua)) browserName = 'Firefox';
  else if (/Chrome|CriOS/i.test(ua) && !/Edg/i.test(ua)) browserName = 'Chrome';
  else if (/Safari/i.test(ua) && !/Chrome|CriOS/i.test(ua)) browserName = 'Safari';

  return { osName, browserName };
}

export function formatTrafficSourceLabel(rawHost, utmSource = '') {
  const utm = String(utmSource || '').trim();
  const host = String(rawHost || '').trim().toLowerCase();
  if (utm) {
    if (/ig|insta/i.test(utm)) return 'Instagram';
    if (/fb|facebook|meta/i.test(utm)) return 'Facebook';
    if (/wa|whatsapp/i.test(utm)) return 'WhatsApp';
    if (/google/i.test(utm)) return 'Google';
    return utm;
  }
  if (!host || host === 'direct' || host === 'internal') return 'Direct';
  if (host.includes('instagram.com')) return 'Instagram';
  if (host.includes('facebook.com') || host.includes('fb.com')) return 'Facebook';
  if (host.includes('whatsapp.com') || host.includes('wa.me')) return 'WhatsApp';
  if (host.includes('google.')) return 'Google';
  if (host.includes('youtube.com') || host.includes('youtu.be')) return 'YouTube';
  if (host.includes('t.co') || host.includes('x.com') || host.includes('twitter.com')) return 'X / Twitter';
  return host;
}

function getReadablePageName(pagePath = '', fallbackTitle = '') {
  const path = String(pagePath || '').toLowerCase();
  if (path === '/' || path === '') return 'Home';
  if (path.startsWith('/collection')) return 'Collection';
  if (path.startsWith('/product')) return 'Product Detail';
  if (path.startsWith('/cart')) return 'Bag';
  if (path.startsWith('/checkout')) return 'Checkout';
  if (path.startsWith('/profile') || path.startsWith('/account')) return 'Profile';
  if (path.startsWith('/signin')) return 'Sign In';
  return fallbackTitle || path;
}

function countEstimatedSessions(timestamps) {
  if (!timestamps.length) return 1;
  const sorted = [...timestamps].sort((a, b) => a - b);
  let count = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] - sorted[i - 1] > 30 * 60 * 1000) {
      count += 1;
    }
  }
  return count;
}

export function formatLocationLabel(city = '', region = '', country = '') {
  const c = String(city || '').trim();
  const r = String(region || '').trim();
  const co = String(country || '').trim();
  if (c && r && r.toLowerCase() !== c.toLowerCase()) return `${c}, ${r}`;
  if (c && co && co.toLowerCase() !== c.toLowerCase()) return `${c}, ${co}`;
  if (c) return c;
  if (r && co) return `${r}, ${co}`;
  return r || co || '';
}

/**
 * Aggregates raw product_views rows into rich per-person profiles,
 * per-product engagement metrics, conversion funnel, city breakdown, and traffic breakdowns.
 */
export function aggregateProductViews(
  rows = [],
  clientsById = new Map(),
  cartsByKey = new Map()
) {
  const list = Array.isArray(rows) ? rows : [];
  const peopleMap = new Map();
  const productMap = new Map();
  const sessionIdsGlobal = new Set();
  const filterCounts = new Map();

  let totalDuration = 0;
  let durationSamples = 0;
  let totalProductViews = 0;
  let totalMediaInteractions = 0;
  let totalSupportClicks = 0;

  for (const row of list) {
    if (!row || !row.product_id) continue;

    const personKey = getPersonIdentityKey(row);
    const clientProfile = row.user_id ? clientsById.get(row.user_id) : null;
    const isIdentified = Boolean(row.user_id || row.viewer_email || clientProfile);
    const displayName =
      clientProfile?.full_name ||
      row.viewer_name ||
      (row.viewer_email ? row.viewer_email.split('@')[0] : getShortGuestLabel(row.visitor_id));
    const email = clientProfile?.email || row.viewer_email || '';
    const phone = clientProfile?.phone || '';
    const rowCity = String(row.visitor_city || clientProfile?.city || '').trim();
    const rowRegion = String(row.visitor_region || clientProfile?.state || '').trim();
    const rowCountry = String(row.visitor_country || clientProfile?.country || '').trim();
    const dur = Math.max(0, Number(row.duration_seconds) || 0);
    const eventType = row.event_type || 'product_view';
    const ts = row.viewed_at || '';
    const tsMs = ts ? new Date(ts).getTime() : 0;
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};

    const entryRaw =
      row.entry_referrer && row.entry_referrer !== 'internal'
        ? row.entry_referrer
        : row.referrer_host && row.referrer_host !== 'internal'
          ? row.referrer_host
          : 'direct';
    const sourceLabel = formatTrafficSourceLabel(entryRaw, row.utm_source);
    const utmParts = [row.utm_source, row.utm_medium, row.utm_campaign].filter(Boolean);
    const utmSummary = utmParts.join(' / ');

    if (row.session_id) sessionIdsGlobal.add(row.session_id);

    if (eventType === 'product_view' || eventType === 'lookbook_focus') {
      totalProductViews += 1;
    } else if (eventType === 'media_interact') {
      totalMediaInteractions += 1;
    } else if (eventType === 'support_click') {
      totalSupportClicks += 1;
    } else if (eventType === 'filter_change') {
      const filterLabel = row.product_title || meta.value || '';
      if (filterLabel) {
        filterCounts.set(filterLabel, (filterCounts.get(filterLabel) || 0) + 1);
      }
    }

    if (dur > 0) {
      totalDuration += dur;
      durationSamples += 1;
    }

    // 1. Aggregate by person
    let person = peopleMap.get(personKey);
    if (!person) {
      const linkedCart =
        (row.user_id && cartsByKey.get(`u:${row.user_id}`)) ||
        (row.visitor_id && cartsByKey.get(`v:${row.visitor_id}`)) ||
        clientProfile?.activeCart ||
        null;
      person = {
        key: personKey,
        userId: row.user_id || null,
        visitorId: row.visitor_id || '',
        isIdentified,
        name: displayName,
        email,
        phone,
        city: rowCity,
        region: rowRegion,
        country: rowCountry,
        activeCart: linkedCart,
        totalEvents: 0,
        totalProductViews: 0,
        totalDurationSeconds: 0,
        addToCartCount: 0,
        checkoutStartCount: 0,
        mediaEngagedCount: 0,
        supportClicks: 0,
        ordersSubmittedCount: 0,
        firstSeenAt: ts,
        lastSeenAt: ts,
        deviceType: row.device_type || 'desktop',
        osName: row.os_name || '',
        browserName: row.browser_name || '',
        screenSize: row.screen_size || '',
        timezoneName: row.timezone_name || '',
        languageCode: row.language_code || '',
        referrerHost: entryRaw,
        sourceLabel,
        utmSummary,
        sessionIds: new Set(),
        timestamps: [],
        pagesVisitedSet: new Set(),
        filtersUsedSet: new Set(),
        productsMap: new Map(),
        timeline: [],
      };
      peopleMap.set(personKey, person);
    }

    if (isIdentified && !person.isIdentified) {
      person.isIdentified = true;
      person.name = displayName;
    }
    if (email && !person.email) person.email = email;
    if (phone && !person.phone) person.phone = phone;
    if (rowCity && !person.city) person.city = rowCity;
    if (rowRegion && !person.region) person.region = rowRegion;
    if (rowCountry && !person.country) person.country = rowCountry;
    if (!person.activeCart) {
      person.activeCart =
        (row.user_id && cartsByKey.get(`u:${row.user_id}`)) ||
        (row.visitor_id && cartsByKey.get(`v:${row.visitor_id}`)) ||
        clientProfile?.activeCart ||
        null;
    }

    person.totalEvents += 1;
    if (eventType === 'product_view' || eventType === 'lookbook_focus') {
      person.totalProductViews += 1;
    }
    if (eventType === 'add_to_cart') person.addToCartCount += 1;
    if (eventType === 'checkout_start') person.checkoutStartCount += 1;
    if (eventType === 'media_interact') person.mediaEngagedCount += 1;
    if (eventType === 'support_click') person.supportClicks += 1;
    if (eventType === 'order_submitted') person.ordersSubmittedCount += 1;
    if (eventType === 'filter_change' && row.product_title) {
      person.filtersUsedSet.add(row.product_title);
    }

    if (row.session_id) person.sessionIds.add(row.session_id);
    if (Number.isFinite(tsMs) && tsMs > 0) person.timestamps.push(tsMs);

    const readablePage = getReadablePageName(row.page_path, row.product_title);
    if (readablePage) person.pagesVisitedSet.add(readablePage);

    person.totalDurationSeconds += dur;

    if (ts && (!person.firstSeenAt || ts < person.firstSeenAt)) {
      person.firstSeenAt = ts;
    }
    if (ts && (!person.lastSeenAt || ts > person.lastSeenAt)) {
      person.lastSeenAt = ts;
      person.deviceType = row.device_type || person.deviceType;
      if (row.os_name) person.osName = row.os_name;
      if (row.browser_name) person.browserName = row.browser_name;
      if (row.screen_size) person.screenSize = row.screen_size;
      if (row.timezone_name) person.timezoneName = row.timezone_name;
      if (row.language_code) person.languageCode = row.language_code;
      if (rowCity) person.city = rowCity;
      if (rowRegion) person.region = rowRegion;
      if (rowCountry) person.country = rowCountry;
    }
    if (entryRaw && entryRaw !== 'direct' && person.referrerHost === 'direct') {
      person.referrerHost = entryRaw;
      person.sourceLabel = formatTrafficSourceLabel(entryRaw, row.utm_source);
    }
    if (utmSummary && !person.utmSummary) {
      person.utmSummary = utmSummary;
    }
    if (!person.osName && row.os_name) person.osName = row.os_name;
    if (!person.browserName && row.browser_name) person.browserName = row.browser_name;
    if (!person.screenSize && row.screen_size) person.screenSize = row.screen_size;
    if (!person.timezoneName && row.timezone_name) person.timezoneName = row.timezone_name;
    if (!person.languageCode && row.language_code) person.languageCode = row.language_code;

    person.timeline.push({
      id: row.id || `${personKey}-${eventType}-${ts}-${person.timeline.length}`,
      eventType,
      productId: row.product_id,
      productTitle: row.product_title || 'Untitled',
      pagePath: row.page_path || '',
      durationSeconds: dur,
      deviceType: row.device_type || 'desktop',
      osName: row.os_name || '',
      browserName: row.browser_name || '',
      city: rowCity,
      sourceLabel,
      metadata: meta,
      viewedAt: ts,
    });

    const isProductEvent =
      PRODUCT_EVENT_TYPES.has(eventType) &&
      !String(row.product_id).startsWith('page:') &&
      !String(row.product_id).startsWith('filter:') &&
      !String(row.product_id).startsWith('support:') &&
      !String(row.product_id).startsWith('order:');

    if (!isProductEvent) continue;

    // 1b. Per-person product map
    let personProd = person.productsMap.get(row.product_id);
    if (!personProd) {
      personProd = {
        productId: row.product_id,
        productSlug: row.product_slug || row.product_id,
        title: row.product_title || 'Untitled Product',
        price: row.product_price,
        visitCount: 0,
        detailViews: 0,
        lookbookViews: 0,
        mediaInteractions: 0,
        addedToCart: false,
        startedCheckout: false,
        totalDurationSeconds: 0,
        lastViewedAt: ts,
      };
      person.productsMap.set(row.product_id, personProd);
    }
    if (eventType === 'product_view') {
      personProd.visitCount += 1;
      personProd.detailViews += 1;
    } else if (eventType === 'lookbook_focus') {
      personProd.visitCount += 1;
      personProd.lookbookViews += 1;
    } else if (eventType === 'media_interact') {
      personProd.mediaInteractions += 1;
    } else if (eventType === 'add_to_cart') {
      personProd.addedToCart = true;
    } else if (eventType === 'checkout_start') {
      personProd.startedCheckout = true;
    }
    personProd.totalDurationSeconds += dur;
    if (ts && (!personProd.lastViewedAt || ts > personProd.lastViewedAt)) {
      personProd.lastViewedAt = ts;
    }

    // 2. Aggregate by product
    let prod = productMap.get(row.product_id);
    if (!prod) {
      prod = {
        productId: row.product_id,
        productSlug: row.product_slug || row.product_id,
        title: row.product_title || 'Untitled Product',
        price: row.product_price,
        totalViews: 0,
        detailViews: 0,
        lookbookViews: 0,
        mediaInteractCount: 0,
        addToCartCount: 0,
        checkoutStartCount: 0,
        totalDurationSeconds: 0,
        durationSamples: 0,
        lastViewedAt: ts,
        viewersMap: new Map(),
      };
      productMap.set(row.product_id, prod);
    }
    if (eventType === 'product_view') {
      prod.totalViews += 1;
      prod.detailViews += 1;
    } else if (eventType === 'lookbook_focus') {
      prod.totalViews += 1;
      prod.lookbookViews += 1;
    } else if (eventType === 'media_interact') {
      prod.mediaInteractCount += 1;
    } else if (eventType === 'add_to_cart') {
      prod.addToCartCount += 1;
    } else if (eventType === 'checkout_start') {
      prod.checkoutStartCount += 1;
    }
    if (dur > 0) {
      prod.totalDurationSeconds += dur;
      prod.durationSamples += 1;
    }
    if (ts && (!prod.lastViewedAt || ts > prod.lastViewedAt)) {
      prod.lastViewedAt = ts;
    }

    let prodViewer = prod.viewersMap.get(personKey);
    if (!prodViewer) {
      prodViewer = {
        key: personKey,
        name: displayName,
        email,
        phone,
        city: rowCity,
        region: rowRegion,
        isIdentified,
        visitCount: 0,
        mediaInteractions: 0,
        totalDurationSeconds: 0,
        addedToCart: false,
        startedCheckout: false,
        lastViewedAt: ts,
      };
      prod.viewersMap.set(personKey, prodViewer);
    }
    if (rowCity && !prodViewer.city) prodViewer.city = rowCity;
    if (eventType === 'product_view' || eventType === 'lookbook_focus') {
      prodViewer.visitCount += 1;
    } else if (eventType === 'media_interact') {
      prodViewer.mediaInteractions += 1;
    }
    if (eventType === 'add_to_cart') prodViewer.addedToCart = true;
    if (eventType === 'checkout_start') prodViewer.startedCheckout = true;
    prodViewer.totalDurationSeconds += dur;
    if (ts && (!prodViewer.lastViewedAt || ts > prodViewer.lastViewedAt)) {
      prodViewer.lastViewedAt = ts;
    }
  }

  const sourceBuckets = new Map();
  const browserBuckets = new Map();
  const cityBuckets = new Map();
  const deviceCounts = { mobile: 0, desktop: 0, tablet: 0 };

  const people = Array.from(peopleMap.values())
    .map((p) => {
      const products = Array.from(p.productsMap.values()).sort(
        (a, b) => b.visitCount - a.visitCount || (b.lastViewedAt > a.lastViewedAt ? 1 : -1)
      );
      const timeline = [...p.timeline].sort((a, b) => (b.viewedAt > a.viewedAt ? 1 : -1));
      const maxVisitsOnSingleProduct = products.reduce((m, item) => Math.max(m, item.visitCount), 0);
      const sessionsCount =
        p.sessionIds.size > 0 ? p.sessionIds.size : countEstimatedSessions(p.timestamps);
      const filtersUsed = Array.from(p.filtersUsedSet);
      const pagesVisited = Array.from(p.pagesVisitedSet);
      const locationLabel = formatLocationLabel(p.city, p.region, p.country);

      let intentScore = 0;
      const intentReasons = [];
      if (p.ordersSubmittedCount > 0) {
        intentScore += 45;
        intentReasons.push('Submitted order');
      }
      if (p.checkoutStartCount > 0) {
        intentScore += 35;
        intentReasons.push('Started checkout');
      }
      if (p.addToCartCount > 0 || (p.activeCart?.itemCount || 0) > 0) {
        intentScore += 28;
        intentReasons.push(
          (p.activeCart?.itemCount || 0) > 0
            ? `${p.activeCart.itemCount} in bag`
            : 'Added to bag'
        );
      }
      if (p.supportClicks > 0) {
        intentScore += 15;
        intentReasons.push('Contacted support');
      }
      if (maxVisitsOnSingleProduct >= 2) {
        intentScore += Math.min(20, maxVisitsOnSingleProduct * 8);
        intentReasons.push(`Repeat views (${maxVisitsOnSingleProduct}x)`);
      } else if (p.totalProductViews >= 1) {
        intentScore += 6;
      }
      if (p.totalDurationSeconds >= 45) {
        intentScore += Math.min(16, Math.floor(p.totalDurationSeconds / 15) * 4);
        intentReasons.push(`${formatDurationCompact(p.totalDurationSeconds)} dwell`);
      } else if (p.totalDurationSeconds >= 10) {
        intentScore += 5;
      }
      if (p.mediaEngagedCount > 0) {
        intentScore += Math.min(10, p.mediaEngagedCount * 3);
        intentReasons.push(`${p.mediaEngagedCount} media swipes/plays`);
      }
      if (filtersUsed.length > 0) {
        intentScore += Math.min(8, filtersUsed.length * 4);
      }
      intentScore = Math.min(100, intentScore);

      const isHotLead =
        p.ordersSubmittedCount > 0 ||
        p.checkoutStartCount > 0 ||
        p.addToCartCount > 0 ||
        (p.activeCart?.itemCount || 0) > 0 ||
        maxVisitsOnSingleProduct >= 2 ||
        p.totalDurationSeconds >= 45;

      const intentTier = isHotLead ? 'Hot Lead' : intentScore >= 20 ? 'Warm' : 'Browsing';

      const srcKey = p.sourceLabel || 'Direct';
      sourceBuckets.set(srcKey, (sourceBuckets.get(srcKey) || 0) + 1);

      const browserLabel = [p.osName, p.browserName].filter(Boolean).join(' · ') || p.deviceType;
      browserBuckets.set(browserLabel, (browserBuckets.get(browserLabel) || 0) + 1);

      if (p.city) {
        const cityKey = p.city;
        cityBuckets.set(cityKey, (cityBuckets.get(cityKey) || 0) + 1);
      }

      if (p.deviceType === 'mobile') deviceCounts.mobile += 1;
      else if (p.deviceType === 'tablet') deviceCounts.tablet += 1;
      else deviceCounts.desktop += 1;

      return {
        key: p.key,
        userId: p.userId,
        visitorId: p.visitorId,
        isIdentified: p.isIdentified,
        name: p.name,
        email: p.email,
        phone: p.phone,
        city: p.city || '',
        region: p.region || '',
        country: p.country || '',
        locationLabel,
        activeCart: p.activeCart || null,
        totalEvents: p.totalEvents,
        totalProductViews: p.totalProductViews,
        uniqueProductsCount: products.length,
        totalDurationSeconds: p.totalDurationSeconds,
        addToCartCount: p.addToCartCount,
        checkoutStartCount: p.checkoutStartCount,
        mediaEngagedCount: p.mediaEngagedCount,
        supportClicks: p.supportClicks,
        ordersSubmittedCount: p.ordersSubmittedCount,
        sessionsCount,
        firstSeenAt: p.firstSeenAt,
        lastSeenAt: p.lastSeenAt,
        deviceType: p.deviceType,
        osName: p.osName,
        browserName: p.browserName,
        screenSize: p.screenSize,
        timezoneName: p.timezoneName,
        languageCode: p.languageCode,
        referrerHost: p.referrerHost,
        sourceLabel: p.sourceLabel,
        utmSummary: p.utmSummary,
        pagesVisited,
        filtersUsed,
        intentScore,
        intentTier,
        intentReasons,
        isHotLead,
        products,
        timeline,
      };
    })
    .sort((a, b) => {
      if (a.isHotLead !== b.isHotLead) return a.isHotLead ? -1 : 1;
      if (b.intentScore !== a.intentScore) return b.intentScore - a.intentScore;
      return b.lastSeenAt > a.lastSeenAt ? 1 : -1;
    });

  const products = Array.from(productMap.values())
    .map((pr) => {
      const viewers = Array.from(pr.viewersMap.values()).sort(
        (a, b) => b.visitCount - a.visitCount || b.totalDurationSeconds - a.totalDurationSeconds
      );
      const repeatViewers = viewers.filter((v) => v.visitCount >= 2).length;
      const bagRate =
        viewers.length > 0 ? Math.min(100, Math.round((pr.addToCartCount / viewers.length) * 100)) : 0;
      return {
        productId: pr.productId,
        productSlug: pr.productSlug,
        title: pr.title,
        price: pr.price,
        totalViews: pr.totalViews,
        detailViews: pr.detailViews,
        lookbookViews: pr.lookbookViews,
        mediaInteractCount: pr.mediaInteractCount,
        uniqueViewers: viewers.length,
        repeatViewers,
        addToCartCount: pr.addToCartCount,
        checkoutStartCount: pr.checkoutStartCount,
        bagRate,
        avgDurationSeconds:
          pr.durationSamples > 0 ? Math.round(pr.totalDurationSeconds / pr.durationSamples) : 0,
        lastViewedAt: pr.lastViewedAt,
        viewers,
      };
    })
    .sort((a, b) => b.totalViews - a.totalViews || b.uniqueViewers - a.uniqueViewers);

  const totalSessions =
    sessionIdsGlobal.size > 0
      ? sessionIdsGlobal.size
      : people.reduce((sum, p) => sum + p.sessionsCount, 0);

  const topSources = Array.from(sourceBuckets.entries())
    .map(([label, visitors]) => ({ label, visitors }))
    .sort((a, b) => b.visitors - a.visitors)
    .slice(0, 6);

  const topBrowsers = Array.from(browserBuckets.entries())
    .map(([label, visitors]) => ({ label, visitors }))
    .sort((a, b) => b.visitors - a.visitors)
    .slice(0, 6);

  const topFilters = Array.from(filterCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const topCities = Array.from(cityBuckets.entries())
    .map(([label, visitors]) => ({ label, visitors }))
    .sort((a, b) => b.visitors - a.visitors)
    .slice(0, 8);

  return {
    summary: {
      totalEvents: list.length,
      totalProductViews,
      uniquePeople: people.length,
      identifiedPeople: people.filter((p) => p.isIdentified).length,
      hotLeadsCount: people.filter((p) => p.isHotLead).length,
      avgDwellSeconds: durationSamples > 0 ? Math.round(totalDuration / durationSamples) : 0,
      totalSessions,
      totalMediaInteractions,
      totalSupportClicks,
      productViewerPeople: people.filter((p) => p.totalProductViews > 0).length,
      addToBagPeople: people.filter((p) => p.addToCartCount > 0 || (p.activeCart?.itemCount || 0) > 0).length,
      checkoutPeople: people.filter((p) => p.checkoutStartCount > 0).length,
      orderPeople: people.filter((p) => p.ordersSubmittedCount > 0).length,
      topSources,
      topBrowsers,
      topCities,
      topDevices: deviceCounts,
      topFilters,
    },
    people,
    products,
  };
}

export function buildTrackingCsv(people = []) {
  const headers = [
    'Person',
    'Email',
    'Phone',
    'Account Type',
    'Hot Lead',
    'Product Viewed',
    'Visits Count',
    'Time Spent (sec)',
    'Added To Bag',
    'Started Checkout',
    'Device',
    'Source',
    'Last Viewed',
    'Sessions',
    'Intent Score',
    'OS',
    'Browser',
    'Viewport',
    'Timezone',
    'UTM',
    'Filters Used',
    'Pages Visited',
    'First Seen',
    'City',
    'Region',
    'Country',
    'Live Cart Items',
  ];

  const rows = [];
  for (const person of Array.isArray(people) ? people : []) {
    const liveCartSummary = Array.isArray(person.activeCart?.items)
      ? person.activeCart.items.map((ci) => `${ci.title} x${ci.quantity}`).join(' | ')
      : '';
    const items =
      Array.isArray(person.products) && person.products.length > 0
        ? person.products
        : [
            {
              title: '(Browsed store pages)',
              visitCount: 0,
              totalDurationSeconds: person.totalDurationSeconds || 0,
              addedToCart: false,
              startedCheckout: false,
              lastViewedAt: person.lastSeenAt || '',
            },
          ];

    for (const item of items) {
      rows.push(
        [
          person.name,
          person.email || '',
          person.phone || '',
          person.isIdentified ? 'Signed-in Client' : 'Guest Visitor',
          person.isHotLead ? 'Yes' : 'No',
          item.title,
          item.visitCount,
          item.totalDurationSeconds,
          item.addedToCart ? 'Yes' : 'No',
          item.startedCheckout ? 'Yes' : 'No',
          person.deviceType,
          person.sourceLabel || person.referrerHost,
          item.lastViewedAt || person.lastSeenAt || '',
          person.sessionsCount || 1,
          person.intentScore ?? 0,
          person.osName || '',
          person.browserName || '',
          person.screenSize || '',
          person.timezoneName || '',
          person.utmSummary || '',
          (person.filtersUsed || []).join(' | '),
          (person.pagesVisited || []).join(' -> '),
          person.firstSeenAt || '',
          person.city || '',
          person.region || '',
          person.country || '',
          liveCartSummary,
        ]
          .map(csvEscapeCell)
          .join(',')
      );
    }
  }

  return [headers.map(csvEscapeCell).join(','), ...rows].join('\n');
}

const LOG_EVENT_META = {
  order_submitted: { level: 'ORDER', label: 'Submitted order' },
  checkout_start: { level: 'CHECKOUT', label: 'Started checkout' },
  add_to_cart: { level: 'BAG', label: 'Added to bag' },
  product_view: { level: 'VIEW', label: 'Viewed product' },
  lookbook_focus: { level: 'VIEW', label: 'Lingered in showcase' },
  media_interact: { level: 'MEDIA', label: 'Inspected media' },
  support_click: { level: 'SUPPORT', label: 'Clicked support' },
  filter_change: { level: 'FILTER', label: 'Applied filter' },
  page_view: { level: 'PAGE', label: 'Visited page' },
};

function summarizeLogMetadata(meta = {}) {
  if (!meta || typeof meta !== 'object') return '';
  const parts = [];
  if (meta.slide_index && meta.total_slides) {
    parts.push(
      `${meta.media_type === 'video' ? 'Video' : 'Slide'} ${meta.slide_index}/${meta.total_slides}`
    );
  }
  if (meta.channel) parts.push(`Channel: ${meta.channel}`);
  if (meta.amount) parts.push(`Amount: INR ${meta.amount}`);
  if (meta.items_count) parts.push(`${meta.items_count} items`);
  if (meta.route) parts.push(`Route: /${meta.route === 'home' ? '' : meta.route}`);
  if (meta.value && !parts.length) parts.push(String(meta.value));
  return parts.join(' · ');
}

/**
 * Normalizes raw product_views events into an unaggregated, newest-first chronological log stream.
 */
export function normalizeTrackingLogEntries(rows = [], clientsById = new Map()) {
  const list = Array.isArray(rows) ? rows : [];
  const entries = [];

  for (let i = 0; i < list.length; i += 1) {
    const row = list[i];
    if (!row) continue;

    const eventType = String(row.event_type || 'product_view').trim() || 'product_view';
    const eventInfo = LOG_EVENT_META[eventType] || {
      level: 'EVENT',
      label: eventType.replace(/_/g, ' '),
    };

    const clientProfile = row.user_id ? clientsById.get(row.user_id) : null;
    const isIdentified = Boolean(row.user_id || row.viewer_email || clientProfile);
    const actorName =
      clientProfile?.full_name ||
      row.viewer_name ||
      (row.viewer_email ? row.viewer_email.split('@')[0] : getShortGuestLabel(row.visitor_id));
    const actorEmail = clientProfile?.email || row.viewer_email || '';
    const actorPhone = clientProfile?.phone || '';
    const actorKey = getPersonIdentityKey(row);

    const city = String(row.visitor_city || '').trim();
    const region = String(row.visitor_region || '').trim();
    const country = String(row.visitor_country || '').trim();
    const locationLabel = formatLocationLabel(city, region, country);

    const entryRaw =
      row.entry_referrer && row.entry_referrer !== 'internal'
        ? row.entry_referrer
        : row.referrer_host && row.referrer_host !== 'internal'
          ? row.referrer_host
          : 'direct';
    const sourceLabel = formatTrafficSourceLabel(entryRaw, row.utm_source);
    const utmSummary = [row.utm_source, row.utm_medium, row.utm_campaign].filter(Boolean).join(' / ');

    const viewedAt = row.viewed_at || '';
    const timestampMs = viewedAt ? new Date(viewedAt).getTime() || 0 : 0;
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const sessionId = String(row.session_id || '').trim();
    const visitorId = String(row.visitor_id || '').trim();
    const sessionShort = (sessionId || visitorId || 'anon').replace(/^s_|^v_/i, '').slice(0, 8).toUpperCase();

    entries.push({
      id: row.id || `log-${i}-${timestampMs}`,
      viewedAt,
      timestampMs,
      eventType,
      level: eventInfo.level,
      eventLabel: eventInfo.label,
      actorKey,
      actorName,
      actorEmail,
      actorPhone,
      isIdentified,
      visitorId,
      sessionId,
      sessionShort,
      city,
      region,
      country,
      locationLabel,
      productId: row.product_id || '',
      productSlug: row.product_slug || '',
      targetTitle: row.product_title || getReadablePageName(row.page_path, 'Storefront'),
      productPrice: Number(row.product_price) || 0,
      pagePath: row.page_path || '',
      durationSeconds: Math.max(0, Number(row.duration_seconds) || 0),
      deviceType: row.device_type || 'desktop',
      osName: row.os_name || '',
      browserName: row.browser_name || '',
      screenSize: row.screen_size || '',
      timezoneName: row.timezone_name || '',
      languageCode: row.language_code || '',
      referrerHost: entryRaw,
      sourceLabel,
      utmSummary,
      metadata: meta,
      detailSummary: summarizeLogMetadata(meta),
    });
  }

  entries.sort((a, b) => b.timestampMs - a.timestampMs);
  return entries;
}

export function buildTrackingLogCsv(logEntries = []) {
  const headers = [
    'Timestamp (ISO)',
    'Level',
    'Event Type',
    'Action',
    'Actor',
    'Email',
    'Account Type',
    'City',
    'Region',
    'Country',
    'Session ID',
    'Visitor ID',
    'Target / Item',
    'Price (INR)',
    'Page Path',
    'Dwell (sec)',
    'Device',
    'OS',
    'Browser',
    'Source',
    'UTM',
    'Details',
  ];

  const rows = (Array.isArray(logEntries) ? logEntries : []).map((entry) =>
    [
      entry.viewedAt || '',
      entry.level || 'EVENT',
      entry.eventType || '',
      entry.eventLabel || '',
      entry.actorName || '',
      entry.actorEmail || '',
      entry.isIdentified ? 'Signed-in Client' : 'Guest Visitor',
      entry.city || '',
      entry.region || '',
      entry.country || '',
      entry.sessionId || '',
      entry.visitorId || '',
      entry.targetTitle || '',
      entry.productPrice > 0 ? entry.productPrice : '',
      entry.pagePath || '',
      entry.durationSeconds || 0,
      entry.deviceType || '',
      entry.osName || '',
      entry.browserName || '',
      entry.sourceLabel || '',
      entry.utmSummary || '',
      entry.detailSummary || '',
    ]
      .map(csvEscapeCell)
      .join(',')
  );

  return [headers.map(csvEscapeCell).join(','), ...rows].join('\n');
}
