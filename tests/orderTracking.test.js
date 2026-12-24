import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrderTrackingSteps,
  getDeliveryStatusMeta,
  getPaymentStatusLabel,
  isSafeExternalTrackingUrl,
  sortOrderStatusHistory,
} from '../src/lib/orderTracking.js';

test('buildOrderTrackingSteps maps milestones cleanly across active and terminal statuses', () => {
  const shipped = buildOrderTrackingSteps({
    delivery_status: 'shipped',
    created_at: '2026-12-24T08:00:00Z',
    confirmed_at: '2026-12-24T09:00:00Z',
    shipped_at: '2026-12-24T11:00:00Z',
  });

  assert.equal(shipped.isTerminal, false);
  assert.equal(shipped.meta.label, 'Shipped');
  assert.equal(shipped.steps.filter((s) => s.completed).length, 4);
  assert.equal(shipped.steps[3].current, true);
  assert.equal(shipped.steps[4].completed, false);

  const cancelled = buildOrderTrackingSteps({ delivery_status: 'cancelled' });
  assert.equal(cancelled.isTerminal, true);
  assert.equal(cancelled.meta.label, 'Cancelled');
  assert.equal(cancelled.steps.some((s) => s.completed), false);
});

test('isSafeExternalTrackingUrl allows https tracking links and blocks unsafe schemes', () => {
  assert.equal(isSafeExternalTrackingUrl('https://www.bluedart.com/track?awb=123'), true);
  assert.equal(isSafeExternalTrackingUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalTrackingUrl('http://insecure.example.com'), false);
  assert.equal(getDeliveryStatusMeta('out_for_delivery').label, 'Out for Delivery');
  assert.equal(getPaymentStatusLabel('confirmed'), 'Paid & Verified');
});

test('sortOrderStatusHistory orders admin tracking updates newest-first', () => {
  const sorted = sortOrderStatusHistory([
    { id: '1', new_delivery_status: 'confirmed', created_at: '2026-12-24T08:00:00Z' },
    { id: '2', new_delivery_status: 'shipped', created_at: '2026-12-24T12:00:00Z' },
    { id: '3', new_delivery_status: 'processing', created_at: '2026-12-24T10:00:00Z' },
  ]);

  assert.deepEqual(
    sorted.map((r) => r.id),
    ['2', '3', '1']
  );
});
