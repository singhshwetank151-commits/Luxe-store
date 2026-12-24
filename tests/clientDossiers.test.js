import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateProductViews, buildTrackingCsv, formatLocationLabel } from '../src/lib/trackingSummary.js';
import { buildClientDossiers, mergeCartRecords } from '../src/lib/clientDossiers.js';

test('Tracking city summary: captures city/region/country, topCities, live cart & CSV columns', () => {
  const clientsById = new Map([
    [
      'u-1',
      { id: 'u-1', full_name: 'Aarav Sharma', email: 'aarav@example.com', phone: '9876543210' },
    ],
  ]);

  const cartsByKey = new Map([
    [
      'u:u-1',
      {
        userId: 'u-1',
        itemCount: 2,
        subtotal: 5998,
        items: [{ productId: 'p-1', title: 'Seiko Prospex', quantity: 2, price: 2999 }],
        updatedAt: '2026-12-23T10:00:00Z',
      },
    ],
  ]);

  const views = [
    {
      id: 'ev-1',
      visitor_id: 'v_aaa111222',
      user_id: 'u-1',
      product_id: 'p-1',
      product_title: 'Seiko Prospex',
      product_price: 2999,
      event_type: 'product_view',
      visitor_city: 'Mumbai',
      visitor_region: 'Maharashtra',
      visitor_country: 'India',
      device_type: 'mobile',
      viewed_at: '2026-12-23T09:50:00Z',
    },
    {
      id: 'ev-2',
      visitor_id: 'v_bbb333444',
      product_id: 'p-2',
      product_title: 'Armani EDT',
      product_price: 1850,
      event_type: 'add_to_cart',
      visitor_city: 'Bengaluru',
      visitor_region: 'Karnataka',
      visitor_country: 'India',
      device_type: 'desktop',
      viewed_at: '2026-12-23T09:55:00Z',
    },
  ];

  const { summary, people } = aggregateProductViews(views, clientsById, cartsByKey);
  assert.equal(summary.topCities.length, 2);
  assert.equal(summary.topCities[0].visitors, 1);

  const aarav = people.find((p) => p.userId === 'u-1');
  assert.equal(aarav.city, 'Mumbai');
  assert.equal(aarav.locationLabel, 'Mumbai, Maharashtra');
  assert.equal(aarav.activeCart.itemCount, 2);

  const csv = buildTrackingCsv(people);
  assert.match(csv, /City,Region,Country,Live Cart Items/);
  assert.match(csv, /Mumbai,Maharashtra,India,Seiko Prospex x2/);
  assert.equal(formatLocationLabel('Delhi', 'Delhi', 'India'), 'Delhi, India');
});

test('Client dossiers: merges visitor_carts & relational carts and correlates addresses & orders', () => {
  const productsById = new Map([
    [
      'prod-uuid-1',
      { id: 'prod-uuid-1', name: 'Michael Kors Watch', brand: 'MK', selling_price: 2999 },
    ],
  ]);

  const merged = mergeCartRecords(
    [
      {
        visitor_id: 'v_guest111',
        user_id: null,
        items: [{ productId: 'prod-uuid-1', title: 'Michael Kors Watch', price: 2999, quantity: 1 }],
        item_count: 1,
        subtotal: 2999,
        visitor_city: 'Jaipur',
        visitor_region: 'Rajasthan',
        updated_at: '2026-12-23T11:00:00Z',
      },
    ],
    [
      {
        id: 'cart-1',
        user_id: 'user-1',
        updated_at: '2026-12-23T11:10:00Z',
        cart_items: [{ id: 'ci-1', product_id: 'prod-uuid-1', quantity: 2 }],
      },
    ],
    productsById
  );

  assert.equal(merged.guestActiveCarts.length, 1);
  assert.equal(merged.guestActiveCarts[0].city, 'Jaipur');
  assert.equal(merged.cartsByUserId.get('user-1').itemCount, 2);
  assert.equal(merged.cartsByUserId.get('user-1').subtotal, 5998);

  const { dossiers, stats } = buildClientDossiers({
    clients: [
      { id: 'user-1', full_name: 'Priya Nair', email: 'priya@example.com', roles: ['customer'] },
      { id: 'user-2', full_name: 'Kabir Mehta', email: 'kabir@example.com', roles: ['customer'] },
    ],
    addresses: [
      {
        id: 'addr-1',
        user_id: 'user-1',
        city: 'Kochi',
        state: 'Kerala',
        country: 'India',
        phone: '9999888877',
        is_default: true,
      },
    ],
    orders: [
      { id: 'ord-1', user_id: 'user-1', final_amount: 2999, delivery_status: 'delivered' },
    ],
    views: [],
    cartsByUserId: merged.cartsByUserId,
  });

  assert.equal(stats.totalClients, 2);
  assert.equal(stats.clientsWithCartCount, 1);
  assert.equal(stats.totalClientBagValue, 5998);
  assert.equal(dossiers[0].id, 'user-1');
  assert.equal(dossiers[0].locationLabel, 'Kochi, Kerala');
  assert.equal(dossiers[0].phone, '9999888877');
  assert.equal(dossiers[0].activeCart.items[0].title, 'Michael Kors Watch');
});
