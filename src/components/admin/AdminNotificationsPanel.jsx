import { useMemo, useState } from 'react';
import { Bell, CheckCircle2, Cookie, Globe, MapPin, Send, Users } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import './AdminNotificationsPanel.css';

const QUICK_ROUTES = [
  { label: 'Home Showcase (/)', url: '/' },
  { label: 'All Categories (/categories)', url: '/categories' },
  { label: 'Full Collection (/collection/all)', url: '/collection/all' },
  { label: 'Gift Set (/collection/gift-set)', url: '/collection/gift-set' },
  { label: "Men's Watches (/collection/mens-watches)", url: '/collection/mens-watches' },
  { label: 'Perfumes (/collection/perfumes)', url: '/collection/perfumes' },
  { label: 'Shopping Bag (/cart)', url: '/cart' },
];

export function AdminNotificationsPanel({
  pushSubscriptions = [],
  pushCampaigns = [],
  cookieConsents = [],
  clients = [],
  products = [],
  onUpdated,
  setFeedback,
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [targetUrl, setTargetUrl] = useState('/collection/all');
  const [imageUrl, setImageUrl] = useState('');
  const [audience, setAudience] = useState('all');
  const [city, setCity] = useState('');
  const [sending, setSending] = useState(false);

  const clientsById = useMemo(() => {
    const map = new Map();
    for (const c of clients || []) {
      if (c?.id) map.set(c.id, c);
    }
    return map;
  }, [clients]);

  const activeSubscribers = useMemo(
    () => (Array.isArray(pushSubscriptions) ? pushSubscriptions : []).filter((s) => s?.is_active !== false),
    [pushSubscriptions]
  );

  const signedInSubsCount = useMemo(
    () => activeSubscribers.filter((s) => Boolean(s?.user_id)).length,
    [activeSubscribers]
  );

  const subCities = useMemo(() => {
    const set = new Set();
    for (const s of activeSubscribers) {
      if (s?.city) set.add(s.city);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeSubscribers]);

  const consentStats = useMemo(() => {
    const list = Array.isArray(cookieConsents) ? cookieConsents : [];
    const total = list.length;
    const analyticsAccepted = list.filter((c) => Boolean(c?.analytics)).length;
    const marketingAccepted = list.filter((c) => Boolean(c?.marketing)).length;
    const essentialOnly = list.filter((c) => !c?.analytics && !c?.marketing).length;
    return {
      total,
      analyticsAccepted,
      marketingAccepted,
      essentialOnly,
      analyticsRate: total > 0 ? Math.round((analyticsAccepted / total) * 100) : 0,
    };
  }, [cookieConsents]);

  const totalDelivered = useMemo(
    () => (Array.isArray(pushCampaigns) ? pushCampaigns : []).reduce((s, c) => s + (Number(c?.sent_count) || 0), 0),
    [pushCampaigns]
  );

  const targetedCount = useMemo(() => {
    if (audience === 'signed_in') return activeSubscribers.filter((s) => Boolean(s?.user_id)).length;
    if (audience === 'guests') return activeSubscribers.filter((s) => !s?.user_id).length;
    if (audience === 'city') {
      const q = city.trim().toLowerCase();
      return q ? activeSubscribers.filter((s) => String(s?.city || '').toLowerCase() === q).length : 0;
    }
    return activeSubscribers.length;
  }, [activeSubscribers, audience, city]);

  const handleApplyProductTarget = (productId) => {
    if (!productId) return;
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    setTargetUrl(`/product/${prod.id}`);
    if (!title.trim()) {
      setTitle(`New Arrival: ${prod.name}`.slice(0, 80));
    }
    if (!body.trim()) {
      setBody(
        `${prod.brand || 'Luxe Store'} — curated piece now available in the collection.`.slice(0, 200)
      );
    }
    if (!imageUrl.trim() && prod.main_image_url) {
      setImageUrl(prod.main_image_url);
    }
  };

  const handleSendBroadcast = async (e) => {
    e.preventDefault();
    if (sending || !supabase) return;
    if (title.trim().length < 2 || body.trim().length < 2) {
      setFeedback?.({ type: 'error', text: 'Enter both a notification title and message.' });
      return;
    }
    if (audience === 'city' && !city.trim()) {
      setFeedback?.({ type: 'error', text: 'Choose or enter a target city.' });
      return;
    }

    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('web-push', {
        body: {
          action: 'send_broadcast',
          title: title.trim(),
          body: body.trim(),
          targetUrl: targetUrl.trim() || '/',
          imageUrl: imageUrl.trim() || null,
          audience,
          city: audience === 'city' ? city.trim() : null,
        },
      });

      if (error || !data?.ok) {
        let msg = data?.error || error?.message || 'Could not send Chrome push notification.';
        try {
          if (error?.context && typeof error.context.json === 'function') {
            const errJson = await error.context.json();
            if (errJson?.error) msg = errJson.error;
          }
        } catch {
          // Keep fallback
        }
        setFeedback?.({ type: 'error', text: msg });
        return;
      }

      setFeedback?.({
        type: 'success',
        text: `Chrome notification sent: ${data.sentCount} delivered, ${data.failedCount} failed${
          data.deactivatedCount ? ` (${data.deactivatedCount} expired removed)` : ''
        }.`,
      });
      setTitle('');
      setBody('');
      setImageUrl('');
      await onUpdated?.();
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="adm-section" aria-label="Chrome Push Notifications and Cookie Consent">
      {/* KPI Strip */}
      <div className="adm-kpi-grid">
        <article className="adm-kpi-card">
          <span>Active Chrome subscribers</span>
          <strong>{activeSubscribers.length}</strong>
          <small>
            {signedInSubsCount} signed-in · {activeSubscribers.length - signedInSubsCount} guests
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Cookie consent responses</span>
          <strong>{consentStats.total}</strong>
          <small>
            {consentStats.analyticsAccepted} analytics · {consentStats.essentialOnly} essential only
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Analytics opt-in rate</span>
          <strong>{consentStats.analyticsRate}%</strong>
          <small>{consentStats.marketingAccepted} opted into personalized drops</small>
        </article>
        <article className="adm-kpi-card">
          <span>Notifications delivered</span>
          <strong>{totalDelivered}</strong>
          <small>{pushCampaigns.length} broadcast campaigns sent</small>
        </article>
      </div>

      {/* Compose Broadcast + Chrome Preview */}
      <div className="adm-push-grid">
        <form className="adm-push-form" onSubmit={handleSendBroadcast}>
          <div className="adm-panel-head">
            <h2>
              <Bell size={16} strokeWidth={1.6} /> Send Chrome notification
            </h2>
            <span className="adm-pill">{targetedCount} subscribers targeted</span>
          </div>

          <div className="adm-push-fields">
            <label className="adm-field">
              <span>Quick-fill from catalog item (optional)</span>
              <select defaultValue="" onChange={(e) => handleApplyProductTarget(e.target.value)}>
                <option value="">Choose a product to promote...</option>
                {products
                  .filter((p) => p.status === 'active')
                  .slice(0, 80)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.brand || 'Luxe Store'})
                    </option>
                  ))}
              </select>
            </label>

            <label className="adm-field">
              <span>Notification title *</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                placeholder="e.g. New Gift Set Drop Live Now"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Notification message *</span>
              <textarea
                rows={3}
                required
                minLength={2}
                maxLength={200}
                placeholder="Limited curated stock just arrived — tap to view the collection."
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>

            <div className="adm-push-two">
              <label className="adm-field">
                <span>Quick destination</span>
                <select
                  value={QUICK_ROUTES.some((r) => r.url === targetUrl) ? targetUrl : ''}
                  onChange={(e) => {
                    if (e.target.value) setTargetUrl(e.target.value);
                  }}
                >
                  <option value="">Custom path...</option>
                  {QUICK_ROUTES.map((r) => (
                    <option key={r.url} value={r.url}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="adm-field">
                <span>Click target path</span>
                <input
                  type="text"
                  maxLength={300}
                  placeholder="/collection/all"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                />
              </label>
            </div>

            <div className="adm-push-two">
              <label className="adm-field">
                <span>Audience</span>
                <select value={audience} onChange={(e) => setAudience(e.target.value)}>
                  <option value="all">All Chrome subscribers ({activeSubscribers.length})</option>
                  <option value="signed_in">Signed-in clients ({signedInSubsCount})</option>
                  <option value="guests">
                    Guest visitors ({activeSubscribers.length - signedInSubsCount})
                  </option>
                  <option value="city">Specific city</option>
                </select>
              </label>

              {audience === 'city' ? (
                <label className="adm-field">
                  <span>Target city</span>
                  <input
                    type="text"
                    list="adm-push-cities"
                    placeholder="e.g. Delhi, Mumbai"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                  <datalist id="adm-push-cities">
                    {subCities.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </label>
              ) : (
                <label className="adm-field">
                  <span>Optional image URL (HTTPS)</span>
                  <input
                    type="url"
                    maxLength={500}
                    placeholder="https://..."
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                  />
                </label>
              )}
            </div>
          </div>

          <div className="adm-push-submit-row">
            <span className="adm-muted-note">
              Requires active Chrome subscribers via &ldquo;Enable Chrome alerts&rdquo; on the store.
            </span>
            <button type="submit" className="adm-primary-btn" disabled={sending}>
              <Send size={15} strokeWidth={1.6} />
              <span>{sending ? 'Sending...' : 'Send Chrome notification'}</span>
            </button>
          </div>
        </form>

        {/* Live Chrome Preview + Subscribers */}
        <div className="adm-push-side">
          <div className="adm-panel">
            <div className="adm-panel-head">
              <h2>Chrome notification preview</h2>
            </div>
            <div className="adm-chrome-preview" aria-label="Chrome Toast Preview">
              <div className="adm-chrome-preview-head">
                <Globe size={13} strokeWidth={1.6} />
                <span>Google Chrome · luxestore.rz.pe · now</span>
              </div>
              <div className="adm-chrome-preview-body">
                <img src="/hero-collection.png" alt="" className="adm-chrome-icon" />
                <div>
                  <strong>{title.trim() || 'Luxe Store · New Arrival'}</strong>
                  <p>
                    {body.trim() ||
                      'Your curated luxury drop message will appear right inside Chrome on desktop and Android.'}
                  </p>
                  <small>Opens: {targetUrl || '/'}</small>
                </div>
              </div>
              {imageUrl.trim() && (
                <img src={imageUrl.trim()} alt="" className="adm-chrome-hero-img" />
              )}
            </div>
          </div>

          <div className="adm-panel">
            <div className="adm-panel-head">
              <h2>
                <Users size={15} strokeWidth={1.6} /> Chrome subscribers ({activeSubscribers.length})
              </h2>
            </div>
            {activeSubscribers.length === 0 ? (
              <p className="adm-empty">
                No browsers subscribed yet. Open the storefront and click &ldquo;Enable Chrome drop alerts&rdquo; in the footer or cookie popup to test.
              </p>
            ) : (
              <div className="adm-compact-list">
                {activeSubscribers.slice(0, 25).map((sub) => {
                  const client = sub.user_id ? clientsById.get(sub.user_id) : null;
                  const label =
                    client?.full_name ||
                    client?.email ||
                    `Guest #${String(sub.visitor_id || '').replace(/^v_/i, '').slice(0, 6).toUpperCase()}`;
                  return (
                    <div key={sub.id} className="adm-compact-row">
                      <div>
                        <strong>{label}</strong>
                        <small>
                          {[sub.browser_name || 'Chrome', sub.os_name, sub.city]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                      <span className="adm-pill adm-pill-confirmed">
                        <CheckCircle2 size={11} strokeWidth={1.6} /> Active
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Split: Sent Campaigns + Recent Cookie Consents */}
      <div className="adm-split-grid">
        <div className="adm-panel">
          <div className="adm-panel-head">
            <h2>Sent notification log ({pushCampaigns.length})</h2>
          </div>
          {pushCampaigns.length === 0 ? (
            <p className="adm-empty">No Chrome push broadcasts sent yet.</p>
          ) : (
            <div className="adm-compact-list">
              {pushCampaigns.map((c) => (
                <div key={c.id} className="adm-compact-row">
                  <div>
                    <strong>{c.title}</strong>
                    <small>
                      {c.body} · Route: {c.target_url} · Audience: {c.audience}
                      {c.audience_city ? ` (${c.audience_city})` : ''}
                    </small>
                  </div>
                  <div className="adm-push-hist-meta">
                    <span className="adm-pill adm-pill-confirmed">{c.sent_count} sent</span>
                    {c.failed_count > 0 && (
                      <span className="adm-pill adm-pill-pending">{c.failed_count} failed</span>
                    )}
                    <small>{new Date(c.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="adm-panel">
          <div className="adm-panel-head">
            <h2>
              <Cookie size={15} strokeWidth={1.6} /> Recent cookie consent log ({cookieConsents.length})
            </h2>
          </div>
          {cookieConsents.length === 0 ? (
            <p className="adm-empty">No cookie choices saved yet.</p>
          ) : (
            <div className="adm-compact-list">
              {cookieConsents.slice(0, 30).map((cc) => {
                const client = cc.user_id ? clientsById.get(cc.user_id) : null;
                const actor =
                  client?.full_name ||
                  client?.email ||
                  `Guest #${String(cc.visitor_id || '').replace(/^v_/i, '').slice(0, 6).toUpperCase()}`;
                return (
                  <div key={cc.visitor_id} className="adm-compact-row">
                    <div>
                      <strong>{actor}</strong>
                      <small>
                        {cc.city ? (
                          <>
                            <MapPin size={10} strokeWidth={1.6} /> {cc.city} ·{' '}
                          </>
                        ) : null}
                        Version {cc.consent_version || 'v1'} ·{' '}
                        {new Date(cc.updated_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                      </small>
                    </div>
                    <div className="adm-chip-cloud">
                      <span className="adm-pill">Essential</span>
                      {cc.analytics && <span className="adm-pill adm-pill-confirmed">Analytics</span>}
                      {cc.marketing && <span className="adm-pill adm-pill-pending">Drops</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
