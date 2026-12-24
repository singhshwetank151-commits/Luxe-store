import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Search,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { formatInr } from '../../lib/currency';
import { buildClientDossiers } from '../../lib/clientDossiers';
import { formatLocationLabel } from '../../lib/trackingSummary';

function getInitials(name = '') {
  const clean = String(name || '').trim();
  if (!clean) return 'CL';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function formatShortTime(iso) {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function buildCartRecoveryText(name, cartItems = []) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  const summary = cartItems
    .slice(0, 3)
    .map((ci) => `${ci.title} (x${ci.quantity})`)
    .join(', ');
  return `Hi ${first}, we noticed you still have ${summary || 'curated items'} in your bag at Luxe Store. Would you like extra photos, sizing info, or help completing your order?`;
}

function makeWaLink(phone, name, cartItems) {
  const digits = String(phone || '').replace(/\D+/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits.length >= 11 && digits.length <= 15 ? digits : '';
  if (!normalized) return '';
  return `https://wa.me/${normalized}?text=${encodeURIComponent(buildCartRecoveryText(name, cartItems))}`;
}

export function AdminClientsPanel({
  clients = [],
  addresses = [],
  orders = [],
  views = [],
  cartsByUserId = new Map(),
  guestActiveCarts = [],
  auditLogs = [],
  currentUserId,
  busyActionKey = '',
  onToggleRestriction,
  formatDate,
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'has_cart' | 'has_orders' | 'restricted'
  const [cityFilter, setCityFilter] = useState('all');
  const [expandedIds, setExpandedIds] = useState(() => new Set());

  const { dossiers, stats } = useMemo(
    () =>
      buildClientDossiers({
        clients,
        addresses,
        orders,
        views,
        cartsByUserId,
      }),
    [clients, addresses, orders, views, cartsByUserId]
  );

  const cityOptions = useMemo(() => {
    const set = new Set();
    for (const c of dossiers) {
      if (c.city) set.add(c.city);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [dossiers]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dossiers.filter((c) => {
      const hasCart = (c.activeCart?.itemCount || 0) > 0;
      if (filter === 'has_cart' && !hasCart) return false;
      if (filter === 'has_orders' && c.ordersCount <= 0) return false;
      if (filter === 'restricted' && !c.is_restricted) return false;
      if (cityFilter !== 'all' && c.city !== cityFilter) return false;

      if (!q) return true;
      const cartText = (c.activeCart?.items || []).map((i) => `${i.title} ${i.brand}`).join(' ');
      const hay = `${c.full_name || ''} ${c.email || ''} ${c.phone || ''} ${c.city} ${c.region} ${cartText} ${c.roles.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [dossiers, filter, cityFilter, search]);

  const totalGuestBagValue = useMemo(
    () => guestActiveCarts.reduce((sum, gc) => sum + (Number(gc.subtotal) || 0), 0),
    [guestActiveCarts]
  );

  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section className="adm-section" aria-label="Clients, Carts and Audit Logs">
      {/* Client & Live Cart KPI Strip */}
      <div className="adm-kpi-grid">
        <article className="adm-kpi-card">
          <span>Registered clients</span>
          <strong>{stats.totalClients}</strong>
          <small>{cityOptions.length} cities represented</small>
        </article>
        <article className="adm-kpi-card">
          <span>Clients with items in bag</span>
          <strong>{stats.clientsWithCartCount}</strong>
          <small>{formatInr(stats.totalClientBagValue)} live cart value</small>
        </article>
        <article className="adm-kpi-card">
          <span>Guest active bags</span>
          <strong>{guestActiveCarts.length}</strong>
          <small>{formatInr(totalGuestBagValue)} guest cart value</small>
        </article>
        <article className="adm-kpi-card">
          <span>Ordering clients</span>
          <strong>{stats.clientsWithOrdersCount}</strong>
          <small>{auditLogs.length} recent audit entries</small>
        </article>
      </div>

      {/* Clients & Active Carts Toolbar */}
      <div className="adm-toolbar">
        <div className="adm-search-wrap">
          <Search size={15} strokeWidth={1.5} />
          <input
            type="search"
            className="adm-search"
            placeholder="Search client, email, phone, city, or item in cart..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {cityOptions.length > 0 && (
          <select
            className="adm-select"
            aria-label="Filter clients by city"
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

        <div className="adm-filter-pills" role="tablist" aria-label="Client filters">
          {[
            { id: 'all', label: `All (${dossiers.length})` },
            { id: 'has_cart', label: `In bag now (${stats.clientsWithCartCount})` },
            { id: 'has_orders', label: `Ordered (${stats.clientsWithOrdersCount})` },
            {
              id: 'restricted',
              label: `Restricted (${dossiers.filter((c) => c.is_restricted).length})`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`adm-filter-pill ${filter === tab.id ? 'is-active' : ''}`}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Registered Client Dossiers */}
      <div className="adm-stack">
        {filteredClients.map((client) => {
          const cartItems = client.activeCart?.items || [];
          const hasCart = cartItems.length > 0;
          const isExpanded = expandedIds.has(client.id);
          const waUrl = hasCart
            ? makeWaLink(client.phone, client.full_name, cartItems)
            : '';
          const mailUrl =
            hasCart && client.email
              ? `mailto:${client.email}?subject=${encodeURIComponent(
                  'Your Luxe Store bag is waiting'
                )}&body=${encodeURIComponent(buildCartRecoveryText(client.full_name, cartItems))}`
              : '';

          return (
            <article
              key={client.id}
              className={`adm-list-card adm-dossier-card ${hasCart ? 'is-hot-lead' : ''}`}
            >
              <div className="adm-list-card-top">
                <div className="adm-dossier-head-left">
                  <div className="adm-avatar-badge is-client" aria-hidden="true">
                    {getInitials(client.full_name || client.email)}
                  </div>
                  <div className="adm-dossier-head-body">
                    <div className="adm-row-title adm-person-title">
                      <span>{client.full_name || 'Unnamed client'}</span>
                      {client.locationLabel && (
                        <span className="adm-pill adm-pill-city">
                          <MapPin size={11} strokeWidth={1.6} />
                          {client.locationLabel}
                        </span>
                      )}
                      {hasCart && (
                        <span className="adm-pill adm-pill-pending">
                          <ShoppingBag size={11} strokeWidth={1.6} />
                          {client.activeCart.itemCount} in bag ·{' '}
                          {formatInr(client.activeCart.subtotal)}
                        </span>
                      )}
                      {client.ordersCount > 0 && (
                        <span className="adm-pill adm-pill-confirmed">
                          {client.ordersCount}{' '}
                          {client.ordersCount === 1 ? 'order' : 'orders'} ·{' '}
                          {formatInr(client.totalSpent)}
                        </span>
                      )}
                      {client.roles.map((r) => (
                        <span key={r} className="adm-pill">
                          {r}
                        </span>
                      ))}
                      {client.is_restricted && (
                        <span className="adm-pill adm-pill-rejected">Restricted</span>
                      )}
                    </div>

                    <div className="adm-row-meta adm-meta-inline">
                      <span>{client.email || 'No email'}</span>
                      {client.phone && <span>· {client.phone}</span>}
                      <span>· Joined {formatDate(client.created_at)}</span>
                      <span>· Last active {formatShortTime(client.lastSeenAt)}</span>
                      {client.productViewsCount > 0 && (
                        <span>· {client.productViewsCount} product views</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="adm-card-actions">
                  {waUrl && (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="adm-outreach-btn adm-outreach-wa"
                    >
                      <MessageCircle size={13} strokeWidth={1.6} />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  {mailUrl && (
                    <a href={mailUrl} className="adm-outreach-btn">
                      <Mail size={13} strokeWidth={1.5} />
                      <span>Email</span>
                    </a>
                  )}
                  <button
                    type="button"
                    className="adm-secondary-btn"
                    onClick={() => toggleExpand(client.id)}
                  >
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    <span>{isExpanded ? 'Hide info' : 'Details'}</span>
                  </button>
                  <button
                    type="button"
                    className="adm-secondary-btn"
                    disabled={client.id === currentUserId || busyActionKey === `client:${client.id}`}
                    onClick={() => onToggleRestriction(client)}
                  >
                    {client.is_restricted ? 'Restore' : 'Restrict'}
                  </button>
                </div>
              </div>

              {/* Live Bag / Cart Showcase */}
              {hasCart ? (
                <div className="adm-live-cart-box">
                  <div className="adm-live-cart-head">
                    <span>
                      <ShoppingBag size={13} strokeWidth={1.6} />
                      Added to cart ({client.activeCart.itemCount}{' '}
                      {client.activeCart.itemCount === 1 ? 'item' : 'items'} ·{' '}
                      {formatInr(client.activeCart.subtotal)})
                    </span>
                    <small>Synced {formatShortTime(client.activeCart.updatedAt)}</small>
                  </div>
                  <div className="adm-live-cart-items">
                    {cartItems.map((ci, idx) => (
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
              ) : (
                <p className="adm-client-empty-bag">
                  No items currently in bag
                  {client.recentViewed.length > 0
                    ? ` · Recently viewed: ${client.recentViewed.map((v) => v.title).slice(0, 2).join(', ')}`
                    : ''}
                </p>
              )}

              {/* Expandable Saved Addresses, Recently Viewed & Orders */}
              {isExpanded && (
                <div className="adm-prod-details-drawer">
                  <div className="adm-prod-details-grid">
                    <div className="adm-prod-detail-block">
                      <span className="adm-insight-label">
                        <MapPin size={12} strokeWidth={1.6} /> Saved addresses ({client.addresses.length})
                      </span>
                      {client.addresses.length > 0 ? (
                        <div className="adm-tx-list">
                          {client.addresses.map((addr) => (
                            <div key={addr.id} className="adm-tx-row">
                              <div>
                                <strong>
                                  {addr.label || 'Address'} — {addr.full_name} ({addr.phone})
                                </strong>
                                <small>
                                  {[
                                    addr.house_building,
                                    addr.street,
                                    addr.landmark,
                                    addr.city,
                                    addr.state,
                                    addr.pin_code,
                                  ]
                                    .filter(Boolean)
                                    .join(', ')}
                                </small>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="adm-muted-note">No saved delivery address yet.</p>
                      )}
                    </div>

                    <div className="adm-prod-detail-block">
                      <span className="adm-insight-label">
                        <Eye size={12} strokeWidth={1.6} /> Recently viewed items ({client.recentViewed.length})
                      </span>
                      {client.recentViewed.length > 0 ? (
                        <div className="adm-tx-list">
                          {client.recentViewed.map((rv) => (
                            <div key={rv.productId} className="adm-tx-row">
                              <div>
                                <strong>{rv.title}</strong>
                                <small>
                                  {rv.price ? `${formatInr(rv.price)} · ` : ''}
                                  {rv.views} {rv.views === 1 ? 'view' : 'views'}
                                </small>
                              </div>
                              <span className="adm-tabular">{formatShortTime(rv.lastViewedAt)}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="adm-muted-note">No viewed items recorded yet.</p>
                      )}
                    </div>
                  </div>

                  {client.orders.length > 0 && (
                    <div className="adm-prod-detail-block" style={{ marginTop: '12px' }}>
                      <span className="adm-insight-label">
                        <Package size={12} strokeWidth={1.6} /> Recent orders ({client.orders.length})
                      </span>
                      <div className="adm-tx-list">
                        {client.orders.slice(0, 5).map((ord) => (
                          <div key={ord.id} className="adm-tx-row">
                            <div>
                              <strong>
                                {ord.order_number} · {formatInr(ord.final_amount)}
                              </strong>
                              <small>
                                {ord.delivery_status} · {ord.payment_status} ·{' '}
                                {(ord.order_items || [])
                                  .map((li) => `${li.product_name_snapshot} x${li.quantity}`)
                                  .join(', ')}
                              </small>
                            </div>
                            <span className="adm-tabular">{formatDate(ord.created_at)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}

        {filteredClients.length === 0 && (
          <p className="adm-empty">No matching clients found.</p>
        )}
      </div>

      {/* Guest Shoppers with Active Bags + Immutable Audit Log */}
      <div className="adm-split-grid" style={{ marginTop: '20px' }}>
        <div className="adm-panel">
          <div className="adm-panel-head">
            <h2>
              <ShoppingBag size={16} strokeWidth={1.5} /> Guest bags active now ({guestActiveCarts.length})
            </h2>
          </div>
          {guestActiveCarts.length > 0 ? (
            <div className="adm-stack">
              {guestActiveCarts.map((gc) => {
                const guestLoc = formatLocationLabel(gc.city, gc.region, gc.country);
                return (
                  <div key={gc.visitorId} className="adm-live-cart-box">
                    <div className="adm-live-cart-head">
                      <span>
                        <Users size={13} strokeWidth={1.5} />
                        Guest #{gc.visitorId.replace(/^v_/i, '').slice(0, 6).toUpperCase()}
                        {guestLoc ? ` · ${guestLoc}` : ''}
                      </span>
                      <small>
                        {gc.itemCount} {gc.itemCount === 1 ? 'item' : 'items'} ·{' '}
                        {formatInr(gc.subtotal)} · {formatShortTime(gc.updatedAt)}
                      </small>
                    </div>
                    <div className="adm-live-cart-items">
                      {gc.items.map((ci, idx) => (
                        <div key={`${ci.productId}-${idx}`} className="adm-live-cart-chip">
                          {ci.image && <img src={ci.image} alt="" />}
                          <div>
                            <strong>{ci.title}</strong>
                            <small>
                              Qty {ci.quantity} · {formatInr(ci.price)}
                            </small>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="adm-empty">
              No anonymous guest bags active right now. Guest carts appear as soon as shoppers add items.
            </p>
          )}
        </div>

        <div className="adm-panel">
          <div className="adm-panel-head">
            <h2>Immutable audit log</h2>
          </div>
          <div className="adm-compact-list">
            {auditLogs.map((log) => (
              <div key={log.id} className="adm-compact-row">
                <div>
                  <strong>{log.action}</strong>
                  <small>
                    {log.entity_type} {log.entity_id || ''}
                  </small>
                </div>
                <span className="adm-tabular">{formatDate(log.created_at)}</span>
              </div>
            ))}
            {auditLogs.length === 0 && <p className="adm-empty">No audit events recorded.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}
