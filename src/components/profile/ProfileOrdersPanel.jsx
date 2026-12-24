import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  MapPin,
  Package,
  RefreshCw,
  ShoppingBag,
  Truck,
  XCircle,
} from 'lucide-react';
import { FALLBACK_WATCH_IMAGE } from '../../data/catalog';
import { formatInr } from '../../lib/currency';
import {
  buildOrderTrackingSteps,
  getDeliveryStatusMeta,
  getPaymentStatusLabel,
  isSafeExternalTrackingUrl,
  sortOrderStatusHistory,
} from '../../lib/orderTracking';
import { withNetworkGuard } from '../../lib/security';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import './ProfileOrdersPanel.css';

function formatOrderDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return '—';
  }
}

export function ProfileOrdersPanel({ user, navigate, onOrderCountChange }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  const loadOrders = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase || !user?.id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const { data, error } = await withNetworkGuard(
        supabase
          .from('orders')
          .select(
            'id, order_number, created_at, updated_at, subtotal_amount, discount_amount, shipping_amount, final_amount, currency, payment_method, payment_status, delivery_status, payment_reference, tracking_number, courier_partner, tracking_url, confirmed_at, shipped_at, delivered_at, cancelled_at, refunded_at, cancellation_reason, refund_reason, refunded_amount, customer_snapshot, delivery_address_snapshot, order_items(id, product_id, product_name_snapshot, product_image_snapshot, variant_label_snapshot, sku_snapshot, quantity, unit_price_at_purchase, total_price), payment_verifications(id, utr_number, verification_status, admin_remarks, submitted_at, verified_at), order_status_history(id, previous_delivery_status, new_delivery_status, new_payment_status, note, created_at)'
          )
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(50),
        15000
      );

      if (error) {
        setErrorMsg(error.message || 'Unable to load your orders right now.');
        return;
      }

      const list = Array.isArray(data) ? data : [];
      setOrders(list);
      onOrderCountChange?.(list.length);
      if (list.length > 0) {
        setExpandedOrderId((prev) => prev || list[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load your orders.');
    } finally {
      setLoading(false);
    }
  }, [user?.id, onOrderCountChange]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const handleCopyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-orders-wrap" aria-label="My Orders">
      <div className="my-orders-head">
        <div>
          <span className="auth-eyebrow">Order History &amp; Live Tracking</span>
          <h2 className="my-orders-title">
            My Orders {orders.length > 0 ? `(${orders.length})` : ''}
          </h2>
        </div>

        <button
          type="button"
          className="auth-secondary-btn my-orders-refresh-btn"
          onClick={loadOrders}
          disabled={loading}
        >
          <RefreshCw size={15} strokeWidth={1.6} className={loading ? 'is-spinning' : ''} />
          <span>{loading ? 'Refreshing...' : 'Refresh status'}</span>
        </button>
      </div>

      {errorMsg && (
        <p className="auth-error" role="alert">
          {errorMsg}
        </p>
      )}

      {loading && orders.length === 0 ? (
        <div className="my-orders-loading" role="status">
          <Clock size={18} strokeWidth={1.5} />
          <span>Loading your orders and tracking updates...</span>
        </div>
      ) : orders.length === 0 ? (
        <div className="my-orders-empty">
          <Package size={28} strokeWidth={1.4} />
          <h3>No orders yet</h3>
          <p>
            Once you place an order while signed in, its invoice summary, courier AWB, and live
            tracking updates from our team will appear here.
          </p>
          <button
            type="button"
            className="auth-submit-btn"
            onClick={() => navigate('/collection/all')}
          >
            <ShoppingBag size={16} strokeWidth={1.5} />
            <span>Explore collection</span>
          </button>
        </div>
      ) : (
        <div className="my-orders-list">
          {orders.map((order) => {
            const isOpen = expandedOrderId === order.id;
            const tracking = buildOrderTrackingSteps(order);
            const deliveryMeta = getDeliveryStatusMeta(order.delivery_status);
            const items = Array.isArray(order.order_items) ? order.order_items : [];
            const verifications = Array.isArray(order.payment_verifications)
              ? order.payment_verifications
              : [];
            const latestVerif = verifications[0] || null;
            const history = sortOrderStatusHistory(order.order_status_history);
            const addr = order.delivery_address_snapshot || {};
            const customer = order.customer_snapshot || {};
            const safeTrackUrl = isSafeExternalTrackingUrl(order.tracking_url)
              ? order.tracking_url
              : '';
            const totalUnits = items.reduce((sum, li) => sum + (Number(li.quantity) || 1), 0);

            return (
              <article
                key={order.id}
                className={`my-order-card ${isOpen ? 'is-expanded' : ''}`}
              >
                <div className="my-order-top">
                  <div className="my-order-summary-col">
                    <div className="my-order-id-line">
                      <strong>{order.order_number}</strong>
                      <span className={`my-order-badge tone-${deliveryMeta.tone}`}>
                        {deliveryMeta.label}
                      </span>
                      <span className="my-order-badge tone-neutral">
                        Payment: {getPaymentStatusLabel(order.payment_status)}
                      </span>
                    </div>

                    <div className="my-order-meta-line">
                      <span>Placed {formatOrderDateTime(order.created_at)}</span>
                      <span>
                        · {totalUnits} {totalUnits === 1 ? 'item' : 'items'}
                      </span>
                      <span>· Total {formatInr(order.final_amount)}</span>
                      {order.courier_partner && <span>· Courier: {order.courier_partner}</span>}
                      {order.tracking_number && <span>· AWB: {order.tracking_number}</span>}
                    </div>
                  </div>

                  <div className="my-order-top-actions">
                    <button
                      type="button"
                      className="auth-secondary-btn my-order-toggle-btn"
                      onClick={() => setExpandedOrderId(isOpen ? null : order.id)}
                      aria-expanded={isOpen}
                    >
                      <span>{isOpen ? 'Hide details' : 'View tracking & details'}</span>
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="my-order-body">
                    {/* Tracking Progress Stepper OR Terminal Banner */}
                    {tracking.isTerminal ? (
                      <div className="my-order-terminal-box" role="status">
                        <XCircle size={18} strokeWidth={1.6} />
                        <div>
                          <strong>
                            Order {deliveryMeta.label}
                            {order.refunded_amount > 0
                              ? ` (${formatInr(order.refunded_amount)})`
                              : ''}
                          </strong>
                          <p>
                            {order.cancellation_reason ||
                              order.refund_reason ||
                              'Updated by Luxe Store team.'}
                            {order.cancelled_at
                              ? ` · ${formatOrderDateTime(order.cancelled_at)}`
                              : order.refunded_at
                                ? ` · ${formatOrderDateTime(order.refunded_at)}`
                                : ''}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="my-order-stepper" aria-label="Delivery Progress">
                        {tracking.steps.map((step) => (
                          <div
                            key={step.id}
                            className={`my-order-step ${step.completed ? 'is-completed' : ''} ${
                              step.current ? 'is-current' : ''
                            }`}
                          >
                            <div className="my-order-step-dot" aria-hidden="true">
                              {step.completed ? (
                                <CheckCircle2 size={15} strokeWidth={2} />
                              ) : (
                                <span className="my-order-step-ring" />
                              )}
                            </div>
                            <div className="my-order-step-text">
                              <strong>{step.label}</strong>
                              {step.timestamp && (
                                <small>{formatOrderDateTime(step.timestamp)}</small>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Courier & External Tracking Card */}
                    {(order.courier_partner || order.tracking_number || safeTrackUrl) && (
                      <div className="my-order-courier-box">
                        <div className="my-order-courier-info">
                          <Truck size={17} strokeWidth={1.6} />
                          <div>
                            <strong>
                              {order.courier_partner
                                ? `Dispatched via ${order.courier_partner}`
                                : 'Shipment tracking details'}
                            </strong>
                            <small>
                              {order.tracking_number
                                ? `Tracking / AWB: ${order.tracking_number}`
                                : 'Tracking link attached below'}
                            </small>
                          </div>
                        </div>

                        <div className="my-order-courier-actions">
                          {order.tracking_number && (
                            <button
                              type="button"
                              className="auth-secondary-btn my-order-mini-btn"
                              onClick={() =>
                                handleCopyText(`awb:${order.id}`, order.tracking_number)
                              }
                            >
                              {copiedKey === `awb:${order.id}` ? (
                                <>
                                  <Check size={14} strokeWidth={1.6} />
                                  <span>Copied AWB</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={14} strokeWidth={1.6} />
                                  <span>Copy AWB</span>
                                </>
                              )}
                            </button>
                          )}

                          {safeTrackUrl && (
                            <a
                              href={safeTrackUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="auth-submit-btn my-order-track-link"
                            >
                              <span>Track package</span>
                              <ExternalLink size={14} strokeWidth={1.6} />
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Items List */}
                    <div className="my-order-items-section">
                      <h4>Items ordered ({items.length})</h4>
                      <div className="my-order-items-list">
                        {items.map((li) => (
                          <div key={li.id} className="my-order-item-row">
                            <img
                              src={li.product_image_snapshot || FALLBACK_WATCH_IMAGE}
                              alt={li.product_name_snapshot || 'Ordered item'}
                              onError={(e) => {
                                e.currentTarget.src = FALLBACK_WATCH_IMAGE;
                              }}
                            />
                            <div className="my-order-item-info">
                              {li.product_id ? (
                                <button
                                  type="button"
                                  className="my-order-item-link"
                                  onClick={() => navigate(`/product/${li.product_id}`)}
                                >
                                  {li.product_name_snapshot}
                                </button>
                              ) : (
                                <strong>{li.product_name_snapshot}</strong>
                              )}
                              <small>
                                SKU {li.sku_snapshot || '—'}
                                {li.variant_label_snapshot ? ` · ${li.variant_label_snapshot}` : ''} · Qty{' '}
                                {li.quantity} × {formatInr(li.unit_price_at_purchase)}
                              </small>
                            </div>
                            <strong className="my-order-item-total">
                              {formatInr(li.total_price)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Shipping Address & Payment Totals Grid */}
                    <div className="my-order-details-grid">
                      <div className="my-order-detail-card">
                        <span className="my-order-detail-label">
                          <MapPin size={13} strokeWidth={1.6} /> Delivery address
                        </span>
                        <strong>{customer.full_name || user?.fullName || 'Client'}</strong>
                        <p>
                          {[addr.house_building, addr.street].filter(Boolean).join(', ')}
                          <br />
                          {[addr.city, addr.state, addr.pin_code || addr.postal_code, addr.country]
                            .filter(Boolean)
                            .join(', ')}
                        </p>
                        {customer.phone && <small>Phone: {customer.phone}</small>}
                      </div>

                      <div className="my-order-detail-card">
                        <span className="my-order-detail-label">Payment &amp; summary</span>
                        <div className="my-order-totals">
                          <div>
                            <span>Subtotal</span>
                            <span>{formatInr(order.subtotal_amount)}</span>
                          </div>
                          {Number(order.discount_amount) > 0 && (
                            <div>
                              <span>Discount</span>
                              <span>−{formatInr(order.discount_amount)}</span>
                            </div>
                          )}
                          <div>
                            <span>Insured delivery</span>
                            <span>
                              {Number(order.shipping_amount) > 0
                                ? formatInr(order.shipping_amount)
                                : 'Complimentary'}
                            </span>
                          </div>
                          <div className="is-grand">
                            <span>Total</span>
                            <strong>{formatInr(order.final_amount)}</strong>
                          </div>
                        </div>
                        {(order.payment_reference || latestVerif?.utr_number) && (
                          <small>
                            Ref / UTR: {order.payment_reference || latestVerif?.utr_number}
                            {latestVerif?.admin_remarks ? ` · ${latestVerif.admin_remarks}` : ''}
                          </small>
                        )}
                      </div>
                    </div>

                    {/* Status Update Timeline Controlled by Admin Panel */}
                    {history.length > 0 && (
                      <div className="my-order-history">
                        <h4>Tracking timeline</h4>
                        <ul>
                          {history.map((h) => {
                            const hMeta = getDeliveryStatusMeta(h.new_delivery_status);
                            return (
                              <li key={h.id}>
                                <span className={`my-order-badge tone-${hMeta.tone}`}>
                                  {hMeta.label}
                                </span>
                                <div className="my-order-history-copy">
                                  <strong>{h.note || `Updated to ${hMeta.label}`}</strong>
                                  <small>{formatOrderDateTime(h.created_at)}</small>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
