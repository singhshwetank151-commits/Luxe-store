import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrackingLogCsv,
  normalizeTrackingLogEntries,
} from '../src/lib/trackingSummary.js';

test('normalizeTrackingLogEntries emits unaggregated chronological entries newest-first', () => {
  const clientsById = new Map([
    [
      'user-1',
      {
        id: 'user-1',
        full_name: 'Riya Kapoor',
        email: 'riya@example.com',
        phone: '9876543210',
      },
    ],
  ]);

  const rawRows = [
    {
      id: 'ev-old',
      visitor_id: 'v_guest123',
      session_id: 's_abc12345',
      product_id: 'p-1',
      product_title: 'Tom Ford Black Orchid',
      product_price: 4500,
      event_type: 'product_view',
      visitor_city: 'Delhi',
      visitor_region: 'Delhi',
      visitor_country: 'India',
      duration_seconds: 22,
      page_path: '/product/tom-ford',
      viewed_at: '2026-12-24T10:00:00Z',
    },
    {
      id: 'ev-mid',
      visitor_id: 'v_guest123',
      session_id: 's_abc12345',
      user_id: 'user-1',
      product_id: 'p-1',
      product_title: 'Tom Ford Black Orchid',
      product_price: 4500,
      event_type: 'add_to_cart',
      visitor_city: 'Delhi',
      visitor_region: 'Delhi',
      visitor_country: 'India',
      page_path: '/product/tom-ford',
      viewed_at: '2026-12-24T10:05:00Z',
    },
    {
      id: 'ev-new',
      visitor_id: 'v_guest123',
      session_id: 's_abc12345',
      user_id: 'user-1',
      product_id: '__checkout__',
      product_title: 'Checkout Page',
      event_type: 'checkout_start',
      visitor_city: 'Delhi',
      visitor_region: 'Delhi',
      visitor_country: 'India',
      metadata: { items_count: 1, amount: 4500 },
      page_path: '/checkout',
      viewed_at: '2026-12-24T10:09:00Z',
    },
  ];

  const logs = normalizeTrackingLogEntries(rawRows, clientsById);
  assert.equal(logs.length, 3);
  assert.equal(logs[0].id, 'ev-new');
  assert.equal(logs[0].level, 'CHECKOUT');
  assert.equal(logs[0].actorName, 'Riya Kapoor');
  assert.equal(logs[0].sessionShort, 'ABC12345');
  assert.equal(logs[1].level, 'BAG');
  assert.equal(logs[2].id, 'ev-old');
  assert.equal(logs[2].level, 'VIEW');
  assert.equal(logs[2].actorName, 'Guest #GUEST1');
});

test('buildTrackingLogCsv preserves one line per event and neutralizes formula prefixes', () => {
  const logs = normalizeTrackingLogEntries([
    {
      id: 'ev-sec',
      visitor_id: 'v_112233',
      session_id: 's_99887766',
      viewer_name: '=CMD()',
      product_id: 'p-1',
      product_title: '+Test Watch',
      event_type: 'product_view',
      visitor_city: 'Mumbai',
      viewed_at: '2026-12-24T11:00:00Z',
    },
  ]);

  const csv = buildTrackingLogCsv(logs);
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Timestamp \(ISO\),Level,Event Type/);
  assert.match(lines[1], /'=CMD\(\)/);
  assert.match(lines[1], /'\+Test Watch/);
  assert.match(lines[1], /,VIEW,/);
});
