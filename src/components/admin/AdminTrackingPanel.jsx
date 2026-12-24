import { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Copy,
  Download,
  Eye,
  Filter,
  Flame,
  Globe,
  Headphones,
  Layers,
  Mail,
  MapPin,
  MessageCircle,
  Monitor,
  Search,
  ShoppingBag,
  Smartphone,
  Tablet,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatInr } from '../../lib/currency';
import {
  aggregateProductViews,
  buildTrackingCsv,
  formatDurationCompact,
} from '../../lib/trackingSummary';

const RANGE_OPTIONS = [
  { id: '24h', label: '24h', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '30d', label: '30 days', ms: 30 * 24 * 60 * 60 * 1000 },
  { id: 'all', label: 'All time', ms: null },
];

const EVENT_LABELS = {
  product_view: 'Viewed product',
  lookbook_focus: 'Lingered in showcase',
  add_to_cart: 'Added to bag',
  checkout_start: 'Started checkout',
  page_view: 'Visited page',
  filter_change: 'Applied filter',
  media_interact: 'Inspected media',
  support_click: 'Clicked support',
  order_submitted: 'Submitted order',
};

const FEED_FILTERS = [
  { id: 'all', label: 'All activity' },
  { id: 'products', label: 'Products & media' },
  { id: 'commerce', label: 'Bag & checkout' },
  { id: 'journey', label: 'Pages, filters & support' },
];

function formatTimeAgo(iso) {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatClockTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

function formatMetadataDetail(row) {
  const meta = row?.metadata;
  if (!meta || typeof meta !== 'object') return '';
  const parts = [];
  if (meta.slide_index && meta.total_slides) {
    parts.push(
      `${meta.media_type === 'video' ? 'Video' : 'Slide'} ${meta.slide_index}/${meta.total_slides}`
    );
  }
  if (meta.channel) parts.push(`Channel: ${meta.channel}`);
  if (meta.amount) parts.push(formatInr(meta.amount));
  if (meta.items_count) parts.push(`${meta.items_count} items`);
  if (meta.route) parts.push(`/${meta.route === 'home' ? '' : meta.route}`);
  return parts.join(' · ');
}

function normalizeWhatsAppDigits(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

function buildFollowUpMessage(name, productTitle, addedToCart) {
  const firstName = String(name || '').trim().split(/\s+/)[0];
  const greeting = firstName && !firstName.startsWith('Guest') ? `Hi ${firstName}` : 'Hi there';
  const watchName = productTitle || 'our collection';
  if (addedToCart) {
    return `${greeting}, we noticed you added the ${watchName} to your bag at Luxe Store. Would you like any extra photos, details, or help completing your order?`;
  }
  return `${greeting}, thanks for checking out the ${watchName} at Luxe Store! Let us know if you'd like more photos, pricing details, or styling advice.`;
}

function buildWhatsAppUrl(phone, name, productTitle, addedToCart) {
  const digits = normalizeWhatsAppDigits(phone);
  if (!digits) return '';
  const text = buildFollowUpMessage(name, productTitle, addedToCart);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function buildMailtoUrl(email, name, productTitle, addedToCart) {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !cleanEmail.includes('@')) return '';
  const subject = addedToCart
    ? `Still interested in ${productTitle || 'your item'}? — Luxe Store`
    : `About the ${productTitle || 'item'} you viewed — Luxe Store`;
  const body = buildFollowUpMessage(name, productTitle, addedToCart);
  return `mailto:${cleanEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function DeviceIcon({ device }) {
  if (device === 'mobile') return <Smartphone size={13} strokeWidth={1.5} />;
  if (device === 'tablet') return <Tablet size={13} strokeWidth={1.5} />;
  return <Monitor size={13} strokeWidth={1.5} />;
}

function getPersonInitials(name = '') {
  const clean = String(name || '').trim();
  if (!clean) return 'GU';
  if (clean.startsWith('Guest #')) return clean.slice(7, 9) || 'GU';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function AdminTrackingPanel({
  views,
  clients,
  visitorCarts = [],
  setupRequired = false,
  setFeedback,
}) {
  const [subView, setSubView] = useState('people'); // 'people' | 'products' | 'feed'
  const [range, setRange] = useState('30d');
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [onlyHotLeads, setOnlyHotLeads] = useState(false);
  const [onlyAddedToBag, setOnlyAddedToBag] = useState(false);
  const [onlySignedIn, setOnlySignedIn] = useState(false);
  const [feedFilter, setFeedFilter] = useState('all');
  const [expandedProductId, setExpandedProductId] = useState(null);
  const [expandedTimelineKeys, setExpandedTimelineKeys] = useState(() => new Set());
  const [copiedContact, setCopiedContact] = useState('');

  const clientsById = useMemo(() => {
    const map = new Map();
    for (const c of clients || []) {
      if (c?.id) map.set(c.id, c);
    }
    return map;
  }, [clients]);

  const cartsByKey = useMemo(() => {
    const map = new Map();
    for (const vc of visitorCarts || []) {
      if (!vc) continue;
      const count = Number(vc.itemCount ?? vc.item_count ?? 0);
      if (count <= 0) continue;
      const uid = vc.userId || vc.user_id;
      const vid = vc.visitorId || vc.visitor_id;
      const normalized = {
        ...vc,
        itemCount: count,
        updatedAt: vc.updatedAt || vc.updated_at || '',
      };
      if (uid) map.set(`u:${uid}`, normalized);
      if (vid) map.set(`v:${vid}`, normalized);
    }
    return map;
  }, [visitorCarts]);

  const rangedViews = useMemo(() => {
    const selected = RANGE_OPTIONS.find((r) => r.id === range);
    if (!selected?.ms) return views;
    const cutoff = Date.now() - selected.ms;
    return views.filter((v) => v?.viewed_at && new Date(v.viewed_at).getTime() >= cutoff);
  }, [views, range]);

  const { summary, people, products } = useMemo(
    () => aggregateProductViews(rangedViews, clientsById, cartsByKey),
    [rangedViews, clientsById, cartsByKey]
  );

  const cityOptions = useMemo(() => {
    const set = new Set();
    for (const p of people) {
      if (p.city) set.add(p.city);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [people]);

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people.filter((p) => {
      if (onlyHotLeads && !p.isHotLead) return false;
      if (onlyAddedToBag && p.addToCartCount <= 0 && (p.activeCart?.itemCount || 0) <= 0) {
        return false;
      }
      if (onlySignedIn && !p.isIdentified) return false;
      if (cityFilter !== 'all' && p.city !== cityFilter) return false;
      if (!q) return true;
      const productText = p.products.map((item) => item.title).join(' ');
      const cartText = Array.isArray(p.activeCart?.items)
        ? p.activeCart.items.map((ci) => ci.title).join(' ')
        : '';
      const filterText = (p.filtersUsed || []).join(' ');
      const hay = `${p.name} ${p.email} ${p.phone} ${p.city} ${p.region} ${p.country} ${p.visitorId} ${p.sourceLabel} ${p.osName} ${p.browserName} ${productText} ${cartText} ${filterText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [people, search, cityFilter, onlyHotLeads, onlyAddedToBag, onlySignedIn]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter((pr) => {
      const viewerNames = pr.viewers.map((v) => `${v.name} ${v.email}`).join(' ');
      const hay = `${pr.title} ${pr.productSlug} ${viewerNames}`.toLowerCase();
      return hay.includes(q);
    });
  }, [products, search]);

  const filteredFeed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rangedViews.slice(0, 200).filter((row) => {
      if (onlySignedIn && !row.user_id && !row.viewer_email) return false;
      const ev = row.event_type || 'product_view';
      if (feedFilter === 'products' && !['product_view', 'lookbook_focus', 'media_interact'].includes(ev)) {
        return false;
      }
      if (feedFilter === 'commerce' && !['add_to_cart', 'checkout_start', 'order_submitted'].includes(ev)) {
        return false;
      }
      if (feedFilter === 'journey' && !['page_view', 'filter_change', 'support_click'].includes(ev)) {
        return false;
      }
      if (!q) return true;
      const hay = `${row.viewer_name || ''} ${row.viewer_email || ''} ${row.visitor_city || ''} ${row.visitor_region || ''} ${row.visitor_id || ''} ${
        row.product_title || ''
      } ${row.event_type || ''} ${row.browser_name || ''} ${row.os_name || ''} ${
        row.entry_referrer || row.referrer_host || ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [rangedViews, search, onlySignedIn, feedFilter]);

  const toggleTimeline = (personKey) => {
    setExpandedTimelineKeys((prev) => {
      const next = new Set(prev);
      if (next.has(personKey)) next.delete(personKey);
      else next.add(personKey);
      return next;
    });
  };

  const handleExportTrackingCsv = () => {
    if (filteredPeople.length === 0) {
      setFeedback({ type: 'error', text: 'No tracking records to export.' });
      return;
    }
    const csv = buildTrackingCsv(filteredPeople);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `luxe-store-visitor-tracking-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'success', text: `Exported detailed tracking for ${filteredPeople.length} visitors.` });
  };

  const handleCopyContact = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedContact(key);
      window.setTimeout(() => setCopiedContact(''), 1800);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  if (setupRequired) {
    return (
      <section className="adm-section" aria-label="Visitor Tracking Setup">
        <div className="adm-panel">
          <div className="adm-panel-head">
            <h2>Activate product &amp; visitor tracking in Supabase</h2>
          </div>
          <p className="adm-subtitle">
            Run the SQL migration files{' '}
            <code>supabase/migrations/20261128_product_view_tracking.sql</code> and{' '}
            <code>supabase/migrations/20261219_detailed_tracking.sql</code> in your Supabase
            Dashboard → <strong>SQL Editor</strong>, then click <strong>Refresh</strong> above.
          </p>
        </div>
      </section>
    );
  }

  const funnelBase = Math.max(1, summary.uniquePeople);

  return (
    <section className="adm-section" aria-label="Customer Product Tracking">
      {/* KPI Summary Strip */}
      <div className="adm-kpi-grid">
        <article className="adm-kpi-card">
          <span>Product views ({RANGE_OPTIONS.find((r) => r.id === range)?.label})</span>
          <strong>{summary.totalProductViews}</strong>
          <small>
            {summary.totalEvents} total events · {summary.totalMediaInteractions} gallery swipes/plays
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Visitors &amp; sessions</span>
          <strong>{summary.uniquePeople}</strong>
          <small>
            {summary.totalSessions} {summary.totalSessions === 1 ? 'session' : 'sessions'} ·{' '}
            {summary.identifiedPeople} signed-in clients
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>High-intent shoppers</span>
          <strong>{summary.hotLeadsCount}</strong>
          <small>
            {summary.addToBagPeople} added to bag · {summary.checkoutPeople} started checkout
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Avg. dwell &amp; support</span>
          <strong>{formatDurationCompact(summary.avgDwellSeconds)}</strong>
          <small>{summary.totalSupportClicks} support inquiries tapped</small>
        </article>
      </div>

      {/* Detailed Funnel, Traffic Sources & Popular Filters Strip */}
      <div className="adm-insights-grid">
        <article className="adm-insight-card">
          <div className="adm-insight-head">
            <TrendingUp size={14} strokeWidth={1.6} />
            <h3>Conversion Funnel</h3>
          </div>
          <div className="adm-funnel-list">
            {[
              { label: 'Visited store', count: summary.uniquePeople },
              { label: 'Viewed product', count: summary.productViewerPeople },
              { label: 'Added to bag', count: summary.addToBagPeople },
              { label: 'Started checkout', count: summary.checkoutPeople },
              { label: 'Submitted order', count: summary.orderPeople },
            ].map((step) => {
              const pct = Math.min(100, Math.round((step.count / funnelBase) * 100));
              return (
                <div key={step.label} className="adm-funnel-row">
                  <div className="adm-funnel-meta">
                    <span>{step.label}</span>
                    <strong>
                      {step.count} <small>({pct}%)</small>
                    </strong>
                  </div>
                  <div className="adm-funnel-track" aria-hidden="true">
                    <div className="adm-funnel-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </article>

        <article className="adm-insight-card">
          <div className="adm-insight-head">
            <MapPin size={14} strokeWidth={1.6} />
            <h3>Top Cities</h3>
          </div>
          {summary.topCities && summary.topCities.length > 0 ? (
            <div className="adm-funnel-list">
              {summary.topCities.slice(0, 5).map((c) => {
                const maxCityVisitors = Math.max(1, summary.topCities[0].visitors);
                const pct = Math.min(100, Math.round((c.visitors / maxCityVisitors) * 100));
                return (
                  <div key={c.label} className="adm-funnel-row">
                    <div className="adm-funnel-meta">
                      <span>{c.label}</span>
                      <strong>
                        {c.visitors} {c.visitors === 1 ? 'visitor' : 'visitors'}
                      </strong>
                    </div>
                    <div className="adm-funnel-track" aria-hidden="true">
                      <div className="adm-funnel-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="adm-muted-note">
              Visitor cities will appear automatically as shoppers browse from new sessions.
            </p>
          )}
        </article>

        <article className="adm-insight-card">
          <div className="adm-insight-head">
            <Globe size={14} strokeWidth={1.6} />
            <h3>Sources &amp; Browsers</h3>
          </div>
          <div className="adm-insight-sub">
            <span className="adm-insight-label">Entry sources</span>
            <div className="adm-chip-cloud">
              {summary.topSources.length > 0 ? (
                summary.topSources.map((s) => (
                  <span key={s.label} className="adm-pill">
                    {s.label}: {s.visitors}
                  </span>
                ))
              ) : (
                <span className="adm-muted-note">No traffic yet</span>
              )}
            </div>
          </div>
          <div className="adm-insight-sub">
            <span className="adm-insight-label">
              Devices ({summary.topDevices.mobile}M / {summary.topDevices.desktop}D /{' '}
              {summary.topDevices.tablet}T)
            </span>
            <div className="adm-chip-cloud">
              {summary.topBrowsers.map((b) => (
                <span key={b.label} className="adm-pill">
                  {b.label}: {b.visitors}
                </span>
              ))}
            </div>
          </div>
          {summary.topFilters.length > 0 && (
            <div className="adm-insight-sub">
              <span className="adm-insight-label">Top filters</span>
              <div className="adm-chip-cloud">
                {summary.topFilters.slice(0, 4).map((f) => (
                  <span key={f.label} className="adm-pill adm-pill-confirmed">
                    {f.label} · {f.count}
                  </span>
                ))}
              </div>
            </div>
          )}
        </article>
      </div>

      {/* Sub-view Switcher & Time Range */}
      <div className="adm-toolbar">
        <div className="adm-filter-pills" role="tablist" aria-label="Tracking views">
          {[
            { id: 'people', label: `By person (${people.length})`, icon: Users },
            { id: 'products', label: `By product (${products.length})`, icon: Eye },
            { id: 'feed', label: 'Live feed', icon: Activity },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={subView === tab.id}
                className={`adm-filter-pill adm-pill-with-icon ${subView === tab.id ? 'is-active' : ''}`}
                onClick={() => setSubView(tab.id)}
              >
                <Icon size={14} strokeWidth={1.5} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="adm-period-switch" aria-label="Date range">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={range === opt.id ? 'is-active' : ''}
              onClick={() => setRange(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button type="button" className="adm-secondary-btn" onClick={handleExportTrackingCsv}>
          <Download size={15} strokeWidth={1.5} />
          <span>Export CSV</span>
        </button>
      </div>

      {/* Search & Intent Filters */}
      <div className="adm-toolbar">
        <div className="adm-search-wrap">
          <Search size={15} strokeWidth={1.5} />
          <input
            type="search"
            className="adm-search"
            placeholder="Search person, city, email, phone, source, browser, or product..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {subView === 'people' && (
          <>
            {cityOptions.length > 0 && (
              <select
                className="adm-select"
                aria-label="Filter visitors by city"
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
              >
                <option value="all">All cities ({cityOptions.length})</option>
                {cityOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className={`adm-filter-pill adm-pill-with-icon ${onlyHotLeads ? 'is-active' : ''}`}
              onClick={() => setOnlyHotLeads((prev) => !prev)}
            >
              <Flame size={14} strokeWidth={1.5} />
              <span>Hot leads only</span>
            </button>
            <button
              type="button"
              className={`adm-filter-pill adm-pill-with-icon ${onlyAddedToBag ? 'is-active' : ''}`}
              onClick={() => setOnlyAddedToBag((prev) => !prev)}
            >
              <ShoppingBag size={14} strokeWidth={1.5} />
              <span>Added to bag</span>
            </button>
          </>
        )}

        {subView === 'feed' &&
          FEED_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`adm-filter-pill ${feedFilter === f.id ? 'is-active' : ''}`}
              onClick={() => setFeedFilter(f.id)}
            >
              {f.label}
            </button>
          ))}

        {subView !== 'products' && (
          <button
            type="button"
            className={`adm-filter-pill adm-pill-with-icon ${onlySignedIn ? 'is-active' : ''}`}
            onClick={() => setOnlySignedIn((prev) => !prev)}
          >
            <UserCheck size={14} strokeWidth={1.5} />
            <span>Signed-in clients only</span>
          </button>
        )}
      </div>

      {/* VIEW 1: BY PERSON — FULL VISITOR DOSSIER & STEP-BY-STEP TIMELINE */}
      {subView === 'people' && (
        <div className="adm-stack">
          {filteredPeople.map((person) => {
            const contactLine = [person.email, person.phone].filter(Boolean).join(' · ');
            const focusProduct =
              person.products.find((item) => item.addedToCart) || person.products[0];
            const waUrl = buildWhatsAppUrl(
              person.phone,
              person.name,
              focusProduct?.title,
              Boolean(focusProduct?.addedToCart)
            );
            const mailUrl = buildMailtoUrl(
              person.email,
              person.name,
              focusProduct?.title,
              Boolean(focusProduct?.addedToCart)
            );
            const timelineOpen = expandedTimelineKeys.has(person.key);
            const envParts = [
              person.osName || person.deviceType,
              person.browserName,
              person.screenSize,
            ].filter(Boolean);

            const activeCartItems = Array.isArray(person.activeCart?.items)
              ? person.activeCart.items
              : [];

            return (
              <article
                key={person.key}
                className={`adm-list-card adm-dossier-card ${
                  person.isHotLead ? 'is-hot-lead' : ''
                }`}
              >
                <div className="adm-list-card-top">
                  <div className="adm-dossier-head-left">
                    <div
                      className={`adm-avatar-badge ${
                        person.isIdentified ? 'is-client' : 'is-guest'
                      }`}
                      aria-hidden="true"
                    >
                      {getPersonInitials(person.name)}
                    </div>
                    <div className="adm-dossier-head-body">
                      <div className="adm-row-title adm-person-title">
                        <span>{person.name}</span>
                        {person.locationLabel && (
                          <span className="adm-pill adm-pill-city">
                            <MapPin size={11} strokeWidth={1.6} />
                            {person.locationLabel}
                          </span>
                        )}
                        <span
                          className={`adm-pill ${
                            person.isHotLead
                              ? 'adm-pill-hot'
                              : person.intentTier === 'Warm'
                                ? 'adm-pill-pending'
                                : ''
                          }`}
                        >
                          {person.isHotLead && <Flame size={11} strokeWidth={1.75} />}
                          {person.intentTier} · {person.intentScore}/100
                        </span>
                        <span
                          className={`adm-pill ${
                            person.isIdentified ? 'adm-pill-confirmed' : ''
                          }`}
                        >
                          {person.isIdentified ? 'Signed-in client' : 'Guest visitor'}
                        </span>
                        <span className="adm-pill">
                          {person.sessionsCount}{' '}
                          {person.sessionsCount === 1 ? 'session' : 'sessions'}
                        </span>
                      </div>

                      <div className="adm-row-meta adm-meta-inline">
                        {contactLine ? <span>{contactLine} · </span> : null}
                        <span>
                          {person.totalProductViews}{' '}
                          {person.totalProductViews === 1 ? 'product view' : 'product views'} across{' '}
                          {person.uniqueProductsCount}{' '}
                          {person.uniqueProductsCount === 1 ? 'item' : 'items'}
                        </span>
                        <span>· {formatDurationCompact(person.totalDurationSeconds)} active dwell</span>
                        <span className="adm-device-tag">
                          · <DeviceIcon device={person.deviceType} /> {envParts.join(' · ')}
                        </span>
                        <span>
                          · Source: {person.sourceLabel}
                          {person.referrerHost &&
                          person.referrerHost !== 'direct' &&
                          person.referrerHost.toLowerCase() !== person.sourceLabel.toLowerCase()
                            ? ` (${person.referrerHost})`
                            : ''}
                        </span>
                        {person.utmSummary && <span>· UTM: {person.utmSummary}</span>}
                        {person.timezoneName && (
                          <span>
                            · {person.timezoneName}
                            {person.languageCode ? ` (${person.languageCode})` : ''}
                          </span>
                        )}
                        <span>
                          · First {formatTimeAgo(person.firstSeenAt)} · Last{' '}
                          {formatTimeAgo(person.lastSeenAt)}
                        </span>
                      </div>

                      {/* Journey Path, Intent Signals & Filters */}
                      {(person.pagesVisited.length > 0 ||
                        person.intentReasons.length > 0 ||
                        person.filtersUsed.length > 0) && (
                        <div className="adm-journey-strip">
                          {person.pagesVisited.length > 0 && (
                            <span className="adm-journey-chip">
                              <Compass size={11} strokeWidth={1.6} />
                              Pages: {person.pagesVisited.join(' → ')}
                            </span>
                          )}
                          {person.filtersUsed.length > 0 && (
                            <span className="adm-journey-chip">
                              <Filter size={11} strokeWidth={1.6} />
                              Filters: {person.filtersUsed.join(', ')}
                            </span>
                          )}
                          {person.intentReasons.length > 0 && (
                            <span className="adm-journey-chip">
                              <Layers size={11} strokeWidth={1.6} />
                              Signals: {person.intentReasons.join(' · ')}
                            </span>
                          )}
                          {person.supportClicks > 0 && (
                            <span className="adm-journey-chip">
                              <Headphones size={11} strokeWidth={1.6} />
                              Support tapped ({person.supportClicks})
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="adm-contact-actions">
                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="adm-outreach-btn adm-outreach-wa"
                      >
                        <MessageCircle size={14} strokeWidth={1.6} />
                        <span>WhatsApp</span>
                      </a>
                    )}
                    {mailUrl && (
                      <a href={mailUrl} className="adm-outreach-btn">
                        <Mail size={14} strokeWidth={1.5} />
                        <span>Email</span>
                      </a>
                    )}
                    {contactLine && (
                      <button
                        type="button"
                        className="adm-secondary-btn"
                        onClick={() => handleCopyContact(person.key, contactLine)}
                      >
                        {copiedContact === person.key ? (
                          <>
                            <Check size={14} strokeWidth={1.5} />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy size={14} strokeWidth={1.5} />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="adm-secondary-btn"
                      onClick={() => toggleTimeline(person.key)}
                    >
                      {timelineOpen ? (
                        <>
                          <ChevronUp size={14} strokeWidth={1.6} />
                          <span>Hide timeline</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown size={14} strokeWidth={1.6} />
                          <span>Timeline ({person.timeline.length})</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Live Shopping Bag Items (for this person) */}
                {activeCartItems.length > 0 && (
                  <div className="adm-live-cart-box">
                    <div className="adm-live-cart-head">
                      <span>
                        <ShoppingBag size={13} strokeWidth={1.6} />
                        Currently in bag ({person.activeCart.itemCount}{' '}
                        {person.activeCart.itemCount === 1 ? 'item' : 'items'} ·{' '}
                        {formatInr(person.activeCart.subtotal)})
                      </span>
                      <small>Updated {formatTimeAgo(person.activeCart.updatedAt)}</small>
                    </div>
                    <div className="adm-live-cart-items">
                      {activeCartItems.map((ci, idx) => (
                        <div key={`${ci.productId}-${idx}`} className="adm-live-cart-chip">
                          {ci.image && <img src={ci.image} alt="" />}
                          <div>
                            <strong>{ci.title}</strong>
                            <small>
                              Qty {ci.quantity} · {formatInr(ci.price)}
                              {ci.variantLabel ? ` · ${ci.variantLabel}` : ''}
                            </small>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Exact Products This Person Saw + Visit Counts */}
                {person.products.length > 0 && (
                  <div className="adm-viewed-table">
                    {person.products.map((item) => (
                      <div key={item.productId} className="adm-viewed-row">
                        <div className="adm-viewed-name">
                          <strong>{item.title}</strong>
                          <small>
                            {item.price ? `${formatInr(item.price)} · ` : ''}
                            {item.detailViews > 0 ? `${item.detailViews} page open` : ''}
                            {item.detailViews > 0 && item.lookbookViews > 0 ? ' · ' : ''}
                            {item.lookbookViews > 0 ? `${item.lookbookViews} showcase` : ''}
                            {item.mediaInteractions > 0
                              ? ` · ${item.mediaInteractions} gallery swipes/plays`
                              : ''}{' '}
                            · Last seen {formatTimeAgo(item.lastViewedAt)}
                          </small>
                        </div>

                        <div className="adm-viewed-metrics">
                          <span className="adm-visit-badge">
                            <Eye size={12} strokeWidth={1.5} />
                            {item.visitCount} {item.visitCount === 1 ? 'visit' : 'visits'}
                          </span>
                          {item.totalDurationSeconds > 0 && (
                            <span className="adm-pill">
                              <Clock size={11} strokeWidth={1.5} />{' '}
                              {formatDurationCompact(item.totalDurationSeconds)}
                            </span>
                          )}
                          {item.addedToCart && (
                            <span className="adm-pill adm-pill-pending">
                              <ShoppingBag size={11} strokeWidth={1.5} /> Added to bag
                            </span>
                          )}
                          {item.startedCheckout && (
                            <span className="adm-pill adm-pill-confirmed">Started checkout</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Expandable Chronological Activity Timeline for this Person */}
                {timelineOpen && (
                  <div className="adm-timeline-box">
                    <div className="adm-timeline-head">
                      <span>Full step-by-step activity log ({person.timeline.length} events)</span>
                    </div>
                    <div className="adm-timeline-list">
                      {person.timeline.slice(0, 60).map((ev) => {
                        const metaDetail = formatMetadataDetail(ev);
                        return (
                          <div key={ev.id} className="adm-timeline-item">
                            <span className="adm-timeline-dot" aria-hidden="true" />
                            <div className="adm-timeline-content">
                              <div className="adm-timeline-main">
                                <span className="adm-pill">
                                  {EVENT_LABELS[ev.eventType] || ev.eventType}
                                </span>
                                <strong>{ev.productTitle}</strong>
                                {ev.durationSeconds > 0 && (
                                  <span className="adm-pill adm-pill-confirmed">
                                    {formatDurationCompact(ev.durationSeconds)} dwell
                                  </span>
                                )}
                              </div>
                              <small>
                                {formatClockTime(ev.viewedAt)} ({formatTimeAgo(ev.viewedAt)})
                                {ev.pagePath ? ` · ${ev.pagePath}` : ''}
                                {metaDetail ? ` · ${metaDetail}` : ''}
                                {ev.browserName ? ` · ${ev.osName || ev.deviceType} · ${ev.browserName}` : ''}
                              </small>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </article>
            );
          })}

          {filteredPeople.length === 0 && (
            <p className="adm-empty">
              No visitor activity recorded in this window yet. Views from shoppers will appear here automatically.
            </p>
          )}
        </div>
      )}

      {/* VIEW 2: BY PRODUCT — MOST VIEWED WATCHES & WHO VIEWED EACH ONE */}
      {subView === 'products' && (
        <div className="adm-stack">
          {filteredProducts.map((prod) => {
            const isExpanded = expandedProductId === prod.productId;
            return (
              <article key={prod.productId} className="adm-list-card">
                <div className="adm-list-card-top">
                  <div>
                    <div className="adm-row-title">
                      {prod.title} {prod.price ? `· ${formatInr(prod.price)}` : ''}
                    </div>
                    <div className="adm-row-meta">
                      {prod.totalViews} total {prod.totalViews === 1 ? 'view' : 'views'} ·{' '}
                      {prod.uniqueViewers} unique {prod.uniqueViewers === 1 ? 'person' : 'people'} ·{' '}
                      {prod.repeatViewers} repeat {prod.repeatViewers === 1 ? 'viewer' : 'viewers'} ·{' '}
                      Avg. dwell {formatDurationCompact(prod.avgDurationSeconds)}
                    </div>
                    <div className="adm-pill-row">
                      <span className="adm-pill">{prod.detailViews} page opens</span>
                      {prod.lookbookViews > 0 && (
                        <span className="adm-pill">{prod.lookbookViews} showcase peeks</span>
                      )}
                      {prod.mediaInteractCount > 0 && (
                        <span className="adm-pill">
                          {prod.mediaInteractCount} photo swipes/plays
                        </span>
                      )}
                      {prod.addToCartCount > 0 && (
                        <span className="adm-pill adm-pill-pending">
                          {prod.addToCartCount} added to bag ({prod.bagRate}%)
                        </span>
                      )}
                      {prod.checkoutStartCount > 0 && (
                        <span className="adm-pill adm-pill-confirmed">
                          {prod.checkoutStartCount} reached checkout
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="adm-secondary-btn"
                    onClick={() =>
                      setExpandedProductId(isExpanded ? null : prod.productId)
                    }
                  >
                    {isExpanded
                      ? 'Hide viewers'
                      : `See ${prod.uniqueViewers} ${prod.uniqueViewers === 1 ? 'viewer' : 'viewers'}`}
                  </button>
                </div>

                {isExpanded && (
                  <div className="adm-viewed-table">
                    {prod.viewers.map((v) => {
                      const vWaUrl = buildWhatsAppUrl(v.phone, v.name, prod.title, v.addedToCart);
                      const vMailUrl = buildMailtoUrl(v.email, v.name, prod.title, v.addedToCart);
                      return (
                        <div key={v.key} className="adm-viewed-row">
                          <div className="adm-viewed-name">
                            <strong>{v.name}</strong>
                            <small>
                              {v.city ? `${v.city} · ` : ''}
                              {v.email || 'Guest visitor'}
                              {v.phone ? ` · ${v.phone}` : ''}
                              {v.mediaInteractions > 0
                                ? ` · ${v.mediaInteractions} media swipes`
                                : ''}{' '}
                              · Last seen {formatTimeAgo(v.lastViewedAt)}
                            </small>
                          </div>
                          <div className="adm-viewed-metrics">
                            <span className="adm-visit-badge">
                              <Eye size={12} strokeWidth={1.5} />
                              {v.visitCount} {v.visitCount === 1 ? 'visit' : 'visits'}
                            </span>
                            {v.totalDurationSeconds > 0 && (
                              <span className="adm-pill">
                                {formatDurationCompact(v.totalDurationSeconds)}
                              </span>
                            )}
                            {v.addedToCart && (
                              <span className="adm-pill adm-pill-pending">Added to bag</span>
                            )}
                            {v.startedCheckout && (
                              <span className="adm-pill adm-pill-confirmed">Checkout</span>
                            )}
                            {vWaUrl && (
                              <a
                                href={vWaUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="adm-outreach-btn adm-outreach-wa"
                              >
                                <MessageCircle size={12} strokeWidth={1.6} />
                                <span>WhatsApp</span>
                              </a>
                            )}
                            {vMailUrl && (
                              <a href={vMailUrl} className="adm-outreach-btn">
                                <Mail size={12} strokeWidth={1.5} />
                                <span>Email</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}

          {filteredProducts.length === 0 && (
            <p className="adm-empty">No product views recorded in this time window yet.</p>
          )}
        </div>
      )}

      {/* VIEW 3: LIVE ACTIVITY FEED */}
      {subView === 'feed' && (
        <div className="adm-panel">
          <div className="adm-panel-head">
            <h2>Detailed shopper activity feed ({filteredFeed.length})</h2>
          </div>
          <div className="adm-compact-list">
            {filteredFeed.map((row) => {
              const clientProfile = row.user_id ? clientsById.get(row.user_id) : null;
              const who =
                clientProfile?.full_name ||
                row.viewer_name ||
                row.viewer_email ||
                `Guest #${String(row.visitor_id || '').replace(/^v_/i, '').slice(0, 6).toUpperCase()}`;
              const metaDetail = formatMetadataDetail(row);
              const envText = [row.os_name, row.browser_name || row.device_type, row.screen_size]
                .filter(Boolean)
                .join(' · ');
              const entry =
                row.entry_referrer && row.entry_referrer !== 'internal'
                  ? row.entry_referrer
                  : row.referrer_host && row.referrer_host !== 'internal'
                    ? row.referrer_host
                    : '';
              return (
                <div key={row.id} className="adm-compact-row">
                  <div>
                    <strong>
                      {who}{' '}
                      <span className="adm-feed-verb">
                        {EVENT_LABELS[row.event_type] || row.event_type || 'viewed'}
                      </span>{' '}
                      {row.product_title}
                    </strong>
                    <small>
                      {row.visitor_city
                        ? `${row.visitor_city}${row.visitor_region ? `, ${row.visitor_region}` : ''} · `
                        : ''}
                      {clientProfile?.email || row.viewer_email || 'Anonymous session'}
                      {row.duration_seconds > 0
                        ? ` · ${formatDurationCompact(row.duration_seconds)} dwell`
                        : ''}
                      {metaDetail ? ` · ${metaDetail}` : ''}
                      {envText ? ` · ${envText}` : ''}
                      {entry ? ` · via ${entry}` : ''}
                      {row.page_path ? ` · ${row.page_path}` : ''}
                    </small>
                  </div>
                  <span className="adm-tabular">
                    {formatTimeAgo(row.viewed_at)}
                    {formatClockTime(row.viewed_at) ? ` · ${formatClockTime(row.viewed_at)}` : ''}
                  </span>
                </div>
              );
            })}

            {filteredFeed.length === 0 && (
              <p className="adm-empty">No recent events match this filter.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
