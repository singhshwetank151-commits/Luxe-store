// Pure helpers for customer-facing Order Details & Delivery Tracking in Profile -> My Orders

export const TRACKING_MILESTONES = [
  { id: 'placed', label: 'Order Placed' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'processing', label: 'Packing' },
  { id: 'shipped', label: 'Shipped' },
  { id: 'out_for_delivery', label: 'Out for Delivery' },
  { id: 'delivered', label: 'Delivered' },
];

export const ORDER_DELIVERY_META = {
  pending_payment: { label: 'Awaiting Payment', tone: 'pending', stepIndex: 0 },
  payment_verification: { label: 'Verifying Payment', tone: 'pending', stepIndex: 0 },
  confirmed: { label: 'Confirmed', tone: 'confirmed', stepIndex: 1 },
  processing: { label: 'Packing Order', tone: 'confirmed', stepIndex: 2 },
  shipped: { label: 'Shipped', tone: 'shipped', stepIndex: 3 },
  out_for_delivery: { label: 'Out for Delivery', tone: 'shipped', stepIndex: 4 },
  delivered: { label: 'Delivered', tone: 'delivered', stepIndex: 5 },
  cancelled: { label: 'Cancelled', tone: 'cancelled', stepIndex: -1 },
  refunded: { label: 'Refunded', tone: 'cancelled', stepIndex: -1 },
};

export const ORDER_PAYMENT_LABELS = {
  pending: 'Pending',
  awaiting_verification: 'Verifying UPI',
  confirmed: 'Paid & Verified',
  failed: 'Failed',
  refunded: 'Refunded',
};

export function getDeliveryStatusMeta(status) {
  const key = String(status || 'pending_payment').trim().toLowerCase();
  return ORDER_DELIVERY_META[key] || { label: key.replace(/_/g, ' '), tone: 'pending', stepIndex: 0 };
}

export function getPaymentStatusLabel(status) {
  const key = String(status || 'pending').trim().toLowerCase();
  return ORDER_PAYMENT_LABELS[key] || key.replace(/_/g, ' ');
}

export function isSafeExternalTrackingUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.length > 500 || /[\r\n\t<>]/.test(clean)) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildOrderTrackingSteps(order) {
  const status = String(order?.delivery_status || 'pending_payment').trim().toLowerCase();
  const meta = getDeliveryStatusMeta(status);
  const isTerminal = status === 'cancelled' || status === 'refunded';

  const timestampByStep = {
    placed: order?.created_at || null,
    confirmed: order?.confirmed_at || null,
    processing: null,
    shipped: order?.shipped_at || null,
    out_for_delivery: null,
    delivered: order?.delivered_at || null,
  };

  const steps = TRACKING_MILESTONES.map((step, idx) => ({
    ...step,
    timestamp: timestampByStep[step.id],
    completed: !isTerminal && meta.stepIndex >= idx,
    current: !isTerminal && meta.stepIndex === idx,
  }));

  return {
    status,
    meta,
    isTerminal,
    steps,
  };
}

export function sortOrderStatusHistory(historyRows = []) {
  return [...(Array.isArray(historyRows) ? historyRows : [])].sort((a, b) => {
    const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return tB - tA;
  });
}
