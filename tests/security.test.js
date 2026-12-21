import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_FINISH_OPTIONS,
  MAX_CART_DISTINCT_ITEMS,
  MAX_ITEM_QUANTITY,
  calculateAuthoritativeCartTotals,
  isSafeRoutePath,
  isValidEmail,
  normalizeUserText,
  safeJsonParse,
  sanitizeAuthUrlError,
  sanitizeCartItems,
  sanitizePlainText,
  MAX_PROOF_FILE_BYTES,
  buildOrdersCsv,
  buildSafeUpiIntentUrl,
  csvEscapeCell,
  evaluateAdminLoginLockout,
  recordAdminLoginFailure,
  validateCheckoutSubmission,
  validateInventoryAdjustment,
  validateOrderLifecycleUpdate,
  validateProductInput,
  validateProfileInput,
  validateStoreSettingsInput,
  validateUpiPaymentProof,
  withNetworkGuard,
  buildGoogleLensSearchUrl,
  isValidDiscordWebhookUrl,
  normalizeLensAutofillResult,
  validateDiscordWebhookInput,
} from '../src/lib/security.js';
import {
  DEFAULT_ADMIN_ROUTE_PATH,
  isAdminRoutePath,
  normalizeAdminRoutePath,
} from '../src/lib/adminRoute.js';
import fs from 'node:fs';
import { formatInr, STORE_CURRENCY } from '../src/lib/currency.js';
import {
  PRODUCTS,
  buildCleanEditionLabel,
  extractBrandOptions,
  extractCategoryOptions,
  extractCategorySummaries,
  filterCatalogProducts,
  isEligibleStorefrontProduct,
  mapSupabaseProduct,
  mergeCatalogProducts,
  normalizeCatalogCopy,
  resolveCategoryNameBySlug,
  setLiveCatalogProducts,
  slugifyCategory,
} from '../src/data/catalog.js';
import {
  aggregateProductViews,
  buildTrackingCsv,
  formatDurationCompact,
  formatTrafficSourceLabel,
  parseUserAgentDetails,
} from '../src/lib/trackingSummary.js';
import {
  buildInventoryCsv,
  getDiscountPercent,
  summarizeAdminCatalog,
} from '../src/lib/inventorySummary.js';

const [sampleProduct] = setLiveCatalogProducts([
  {
    id: 'chronograph-silver-skeleton',
    name: 'Sovereign Silver Skeleton',
    slug: 'sovereign-silver-skeleton-chronograph',
    sku: 'silver-41',
    brand: 'Luxe Store',
    selling_price: 14800,
    main_image_url: 'https://example.supabase.co/watch-silver.png',
    status: 'active',
    categories: { name: 'Mechanical Skeleton' },
    inventory: [{ available_quantity: 5, stock_status: 'in_stock' }],
  },
]);
const sampleVariant = sampleProduct.variants[0];

test('Access control & routing: blocks open redirects and dangerous schemes', () => {
  assert.equal(isSafeRoutePath('/profile'), true);
  assert.equal(isSafeRoutePath('/signin'), true);
  assert.equal(isSafeRoutePath('/product/chronograph-silver-skeleton'), true);

  assert.equal(isSafeRoutePath('//evil.com'), false);
  assert.equal(isSafeRoutePath('/\\evil.com'), false);
  assert.equal(isSafeRoutePath('https://evil.com/phish'), false);
  assert.equal(isSafeRoutePath('javascript:alert(1)'), false);
  assert.equal(isSafeRoutePath('/ok\nSet-Cookie: a=1'), false);
  assert.equal(isSafeRoutePath(null), false);
});

test('Cart tampering protection: re-hydrates prices from catalog and drops invalid items', () => {
  const tamperedStorage = [
    {
      productId: sampleProduct.id,
      variantId: sampleVariant.id,
      title: '<script>alert(1)</script>',
      price: 1, // Attempted price manipulation
      quantity: 2,
    },
    {
      productId: 'fake-product-id',
      variantId: 'fake-variant',
      price: 1,
      quantity: 3,
    },
    {
      productId: sampleProduct.id,
      variantId: sampleVariant.id,
      quantity: 500, // Exceeds MAX_ITEM_QUANTITY
    },
    {
      productId: sampleProduct.id,
      variantId: sampleVariant.id,
      quantity: -4, // Negative quantity
    },
    {
      productId: sampleProduct.id,
      variantId: sampleVariant.id,
      quantity: 1.5, // Non-integer quantity
    },
  ];

  const sanitized = sanitizeCartItems(tamperedStorage);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].price, sampleProduct.price);
  assert.equal(sanitized[0].title, sampleProduct.title);
  assert.equal(sanitized[0].quantity, MAX_ITEM_QUANTITY);
});

test('Checkout pricing & boundary validation: rejects tampered prices and out-of-range quantities', () => {
  const valid = calculateAuthoritativeCartTotals([
    { productId: sampleProduct.id, variantId: sampleVariant.id, quantity: 2 },
  ]);
  assert.equal(valid.ok, true);
  assert.equal(valid.subtotal, sampleProduct.price * 2);
  assert.equal(valid.total, sampleProduct.price * 2);
  assert.equal(valid.itemCount, 2);

  // Price mismatch tampering rejected
  const tamperedPrice = calculateAuthoritativeCartTotals([
    { productId: sampleProduct.id, variantId: sampleVariant.id, quantity: 1, price: 10 },
  ]);
  assert.equal(tamperedPrice.ok, false);

  // Zero, negative, fractional, and over-limit quantities rejected
  for (const badQty of [0, -1, 1.5, NaN, MAX_ITEM_QUANTITY + 1]) {
    const res = calculateAuthoritativeCartTotals([
      { productId: sampleProduct.id, variantId: sampleVariant.id, quantity: badQty },
    ]);
    assert.equal(res.ok, false, `Expected quantity ${badQty} to be rejected`);
  }

  // Excessive distinct items rejected
  const tooMany = Array.from({ length: MAX_CART_DISTINCT_ITEMS + 1 }, (_, i) => ({
    productId: sampleProduct.id,
    variantId: sampleVariant.id,
    quantity: 1,
    _idx: i,
  }));
  assert.equal(calculateAuthoritativeCartTotals(tooMany).ok, false);
});

test('Checkout submission validation: enforces contact fields and catalog totals', () => {
  const validCheckout = validateCheckoutSubmission({
    items: [{ productId: sampleProduct.id, variantId: sampleVariant.id, quantity: 1 }],
    customerName: 'Alexander Vance',
    customerEmail: 'alex@example.com',
    customerPhone: '+1 212 555 0194',
    shippingAddress: '745 Fifth Avenue, Suite 1400',
    cityPostal: 'New York, 10151',
  });
  assert.equal(validCheckout.ok, true);
  assert.equal(validCheckout.quote.total, sampleProduct.price);

  const badEmail = validateCheckoutSubmission({
    items: [{ productId: sampleProduct.id, variantId: sampleVariant.id, quantity: 1 }],
    customerName: 'Alexander Vance',
    customerEmail: 'invalid-email',
    customerPhone: '+1 212 555 0194',
    shippingAddress: '745 Fifth Avenue',
    cityPostal: 'New York',
  });
  assert.equal(badEmail.ok, false);
});

test('Profile & privilege protection: pins verified email, preserves Unicode/emoji/Arabic & literal text, allowlists finish', () => {
  const res = validateProfileInput(
    {
      fullName: '  José مرحبا 🎉 <b>hi</b> ',
      email: 'attacker@evil.com',
      phone: '+91 98765 43210',
      address: '745 Fifth Avenue',
      city: 'New York',
      postalCode: '10151',
      country: 'United States',
      preferredFinish: 'Admin Secret Role',
    },
    'verified-client@gmail.com'
  );

  assert.equal(res.ok, true);
  assert.equal(res.data.email, 'verified-client@gmail.com');
  assert.equal(res.data.fullName, 'José مرحبا 🎉 <b>hi</b>');
  assert.equal(res.data.preferredFinish, ALLOWED_FINISH_OPTIONS[0]);

  // 5,000-word wall of text truncated cleanly without crashing
  const wall = 'word '.repeat(5000);
  assert.ok(normalizeUserText(wall, 100).length <= 100);

  const shortPhone = validateProfileInput(
    {
      fullName: 'Alexander Vance',
      phone: '123',
      address: '745 Fifth Avenue',
      city: 'New York',
      postalCode: '10151',
      country: 'US',
    },
    'verified-client@gmail.com'
  );
  assert.equal(shortPhone.ok, false);
});

test('XSS sanitization: strips angle brackets and control chars from URL errors & plain text', () => {
  const sanitized = sanitizeAuthUrlError('<script>alert(1)</script>\x00Invalid OAuth state');
  assert.equal(sanitized.includes('<'), false);
  assert.equal(sanitized.includes('>'), false);
  assert.equal(sanitized.includes('\x00'), false);
  assert.equal(sanitizePlainText('A'.repeat(400), 100).length, 100);
});

test('Prototype pollution & ReDoS immunity: strips __proto__/constructor and completes long inputs immediately', () => {
  const polluted = safeJsonParse('{"__proto__":{"polluted":true},"constructor":{"bad":1},"ok":42}');
  assert.equal(polluted.ok, 42);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.hasOwn(polluted, 'constructor'), false);
  assert.equal(safeJsonParse('x'.repeat(70000)), null);

  const start = performance.now();
  assert.equal(isValidEmail(`${'a'.repeat(10000)}@`), false);
  assert.equal(isValidEmail('valid.client@luxestore.com'), true);
  assert.ok(performance.now() - start < 50);
});

test('Admin operations validation: enforces inventory integer bounds & order status/URL allowlist', () => {
  assert.equal(validateInventoryAdjustment({ quantity: -1, threshold: 5 }).ok, false);
  assert.equal(validateInventoryAdjustment({ quantity: 2.5, threshold: 5 }).ok, false);
  assert.equal(validateInventoryAdjustment({ quantity: 20, threshold: 5, notes: '<script>x</script>' }).ok, true);

  assert.equal(
    validateOrderLifecycleUpdate({ status: 'hacked_status' }).ok,
    false
  );
  assert.equal(
    validateOrderLifecycleUpdate({
      status: 'shipped',
      trackingUrl: 'javascript:alert(1)',
    }).ok,
    false
  );
  assert.equal(
    validateOrderLifecycleUpdate({
      status: 'shipped',
      trackingNumber: 'AWB123',
      courierPartner: 'Sequel',
      trackingUrl: 'https://track.example.com/AWB123',
    }).ok,
    true
  );
});

test('Slow network guard: times out hung requests cleanly instead of leaving endless spinner', async () => {
  await assert.rejects(
    withNetworkGuard(() => new Promise(() => {}), 30),
    /Request timed out/
  );
  const okResult = await withNetworkGuard(Promise.resolve('done'), 100);
  assert.equal(okResult, 'done');
});

test('Currency formatting: formats prices in INR and keeps all catalog prices in ₹', () => {
  assert.equal(STORE_CURRENCY, 'INR');
  assert.equal(formatInr(14800), '₹14,800');
  assert.equal(formatInr(125000), '₹1,25,000');
  assert.equal(formatInr(14800.5), '₹14,800.50');
  assert.equal(formatInr(NaN), '₹0');
  assert.equal(sampleProduct.formattedPrice.startsWith('₹') && !sampleProduct.formattedPrice.includes('$'), true);
  assert.equal(PRODUCTS.length, 0);
});

test('UPI payment proof validation: enforces UTR format, optional VPA, and safe image MIME/size limits', () => {
  const validProof = validateUpiPaymentProof({
    utrNumber: ' 4231 9988 1234 ',
    payerUpiId: 'client.name@okaxis',
    customerNote: 'Paid via Google Pay',
    file: { type: 'image/png', size: 1024 * 512 },
  });
  assert.equal(validProof.ok, true);
  assert.equal(validProof.data.utrNumber, '423199881234');
  assert.equal(validProof.data.payerUpiId, 'client.name@okaxis');

  // Short or invalid UTR rejected
  assert.equal(validateUpiPaymentProof({ utrNumber: '12345' }).ok, false);
  assert.equal(validateUpiPaymentProof({ utrNumber: 'UTR-<script>' }).ok, false);

  // Invalid VPA rejected
  assert.equal(
    validateUpiPaymentProof({ utrNumber: '423199881234', payerUpiId: 'not-a-upi-id' }).ok,
    false
  );

  // Disallowed file types (SVG / PDF) and oversized files rejected
  assert.equal(
    validateUpiPaymentProof({
      utrNumber: '423199881234',
      file: { type: 'image/svg+xml', size: 1024 },
    }).ok,
    false
  );
  assert.equal(
    validateUpiPaymentProof({
      utrNumber: '423199881234',
      file: { type: 'application/pdf', size: 1024 },
    }).ok,
    false
  );
  assert.equal(
    validateUpiPaymentProof({
      utrNumber: '423199881234',
      file: { type: 'image/jpeg', size: MAX_PROOF_FILE_BYTES + 1 },
    }).ok,
    false
  );
});

test('UPI intent URL builder: generates strict INR upi://pay links and rejects unsafe inputs', () => {
  const url = buildSafeUpiIntentUrl({
    upiId: 'shw2100@ibl',
    payeeName: 'TIMESSELLERS',
    amount: 14800,
    orderNumber: 'LX-20261127-1234',
  });
  assert.ok(url.startsWith('upi://pay?'));
  assert.ok(url.includes('pa=shw2100%40ibl'));
  assert.ok(url.includes('am=14800.00'));
  assert.ok(url.includes('cu=INR'));
  assert.ok(url.includes('tn=LX-20261127-1234'));

  assert.equal(buildSafeUpiIntentUrl({ upiId: 'javascript:alert(1)', amount: 100 }), '');
  assert.equal(buildSafeUpiIntentUrl({ upiId: 'shw2100@ibl', amount: 0 }), '');
  assert.equal(buildSafeUpiIntentUrl({ upiId: 'shw2100@ibl', amount: -500 }), '');
});

test('Admin product validation: enforces valid INR price, SKU, stock bounds, and safe image URLs', () => {
  const valid = validateProductInput({
    name: 'Celestial Skeleton 41mm',
    brand: 'Luxe Store',
    sku: 'ls-cel-41',
    sellingPrice: 24500,
    originalPrice: 29900,
    stockQuantity: 8,
    lowStockThreshold: 2,
    mainImageUrl: 'https://example.supabase.co/storage/v1/object/public/product-images/watch.png',
    status: 'active',
    specsText: 'Movement: Automatic\nCrystal: Sapphire',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.sku, 'LS-CEL-41');
  assert.equal(valid.data.sellingPrice, 24500);
  assert.equal(valid.data.specs.length, 2);

  assert.equal(
    validateProductInput({ name: 'Bad Price', sku: 'LS-1', sellingPrice: -100, stockQuantity: 1 }).ok,
    false
  );
  assert.equal(
    validateProductInput({
      name: 'XSS Img',
      sku: 'LS-2',
      sellingPrice: 12000,
      stockQuantity: 1,
      mainImageUrl: 'javascript:alert(1)',
    }).ok,
    false
  );
});

test('Admin store settings validation: enforces valid UPI VPA and HTTPS QR image URLs', () => {
  const valid = validateStoreSettingsInput({
    storeName: 'TIMESSELLERS',
    upiId: 'shw2100@ibl',
    upiDisplayName: 'TIMESSELLERS',
    upiQrImageUrl: 'https://example.supabase.co/storage/v1/object/public/store-assets/qr.png',
    upiPaymentInstructions: 'Scan QR and submit 12-digit UTR.',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.upi_id, 'shw2100@ibl');

  assert.equal(
    validateStoreSettingsInput({ storeName: 'TIMESSELLERS', upiId: 'not-a-vpa' }).ok,
    false
  );
  assert.equal(
    validateStoreSettingsInput({
      storeName: 'TIMESSELLERS',
      upiId: 'shw2100@ibl',
      upiQrImageUrl: 'javascript:alert(1)',
    }).ok,
    false
  );
});

test('Orders CSV export: prevents spreadsheet formula injection and formats Indian addresses cleanly', () => {
  assert.equal(csvEscapeCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(csvEscapeCell('+919876543210'), "'+919876543210");

  const csv = buildOrdersCsv([
    {
      order_number: 'LS-20261127-ABCD',
      created_at: '2026-11-27T10:00:00Z',
      customer_snapshot: {
        full_name: '=HYPERLINK("http://evil.com","Click")',
        email: 'client@example.com',
        phone: '+91 98765 43210',
      },
      delivery_address_snapshot: {
        street: 'Linking Road, Bandra',
        city: 'Mumbai',
        state: 'Maharashtra',
        postal_code: '400050',
      },
      order_items: [{ product_name_snapshot: 'Aurelia 18K Gold', quantity: 1 }],
      final_amount: 32500,
      payment_method: 'upi',
      payment_status: 'confirmed',
      delivery_status: 'shipped',
      payment_reference: '423199881234',
      courier_partner: 'Blue Dart',
      tracking_number: 'BD123456',
    },
  ]);

  assert.ok(csv.includes('Order Number,Date,Customer Name'));
  assert.ok(csv.includes('"\'=HYPERLINK'));
  assert.ok(csv.includes('400050'));
  assert.ok(csv.includes('Aurelia 18K Gold x1'));
});

test('Live Supabase catalog mapping: maps INR prices and merges cleanly with fallback catalog', () => {
  const mapped = mapSupabaseProduct({
    id: 'db-watch-1',
    name: 'Sovereign Tourbillon Live',
    slug: 'sovereign-tourbillon-live',
    sku: 'LS-LIVE-01',
    brand: 'Luxe Atelier',
    selling_price: 45000,
    original_price: 52000,
    main_image_url: 'https://example.supabase.co/watch.png',
    status: 'active',
    categories: { name: 'Haute Horlogerie' },
    inventory: [{ available_quantity: 4, stock_status: 'in_stock' }],
  });

  assert.equal(mapped.formattedPrice, '₹45,000');
  assert.equal(mapped.formattedOriginalPrice, '₹52,000');
  assert.equal(mapped.source, 'supabase');
  assert.equal(mapped.variants[0].available, true);

  assert.equal(mergeCatalogProducts([]).length, 0);

  const merged = mergeCatalogProducts([
    {
      id: 'db-watch-1',
      name: 'Sovereign Tourbillon Live',
      slug: 'sovereign-tourbillon-live',
      sku: 'LS-LIVE-01',
      selling_price: 45000,
      main_image_url: 'https://example.supabase.co/watch.png',
    },
  ]);
  assert.equal(merged[0].id, 'db-watch-1');
  assert.equal(merged.length, 1);
});

test('Randomized admin URL: blocks predictable /admin slugs and requires opaque path match', () => {
  assert.equal(normalizeAdminRoutePath('/admin'), DEFAULT_ADMIN_ROUTE_PATH);
  assert.equal(normalizeAdminRoutePath('/admin-panel'), DEFAULT_ADMIN_ROUTE_PATH);
  assert.equal(normalizeAdminRoutePath('/login'), DEFAULT_ADMIN_ROUTE_PATH);
  assert.equal(normalizeAdminRoutePath('/short'), DEFAULT_ADMIN_ROUTE_PATH);
  assert.equal(normalizeAdminRoutePath('vault-9a8b7c6d5e4f'), '/vault-9a8b7c6d5e4f');

  assert.equal(isAdminRoutePath('/admin'), false);
  assert.equal(isAdminRoutePath('/admin/orders'), false);
  assert.equal(isAdminRoutePath(DEFAULT_ADMIN_ROUTE_PATH), true);
  assert.equal(isAdminRoutePath(`${DEFAULT_ADMIN_ROUTE_PATH}/`), true);
  assert.equal(isAdminRoutePath('/vault-9a8b7c6d5e4f', '/vault-9a8b7c6d5e4f'), true);
});

test('Admin login brute-force protection: applies progressive cooldowns after 3, 4, and 5 failures', () => {
  const t0 = 1_700_000_000_000;
  let state = { failures: 0, lockedUntil: 0 };

  state = recordAdminLoginFailure(state, t0);
  assert.equal(evaluateAdminLoginLockout(state, t0).locked, false);

  state = recordAdminLoginFailure(state, t0);
  assert.equal(evaluateAdminLoginLockout(state, t0).locked, false);

  // 3rd failure -> 15s cooldown
  state = recordAdminLoginFailure(state, t0);
  assert.equal(evaluateAdminLoginLockout(state, t0).locked, true);
  assert.equal(evaluateAdminLoginLockout(state, t0).remainingSeconds, 15);

  // 4th failure -> 60s cooldown
  state = recordAdminLoginFailure(state, t0 + 20_000);
  assert.equal(evaluateAdminLoginLockout(state, t0 + 20_000).remainingSeconds, 60);

  // 5th failure -> 300s (5-minute) lockout
  state = recordAdminLoginFailure(state, t0 + 90_000);
  assert.equal(evaluateAdminLoginLockout(state, t0 + 90_000).remainingSeconds, 300);
  assert.equal(evaluateAdminLoginLockout(state, t0 + 90_000 + 301_000).locked, false);
});

test('Multi-photo product gallery: validates up to 20 safe URLs and orders primary photo first', () => {
  const valid = validateProductInput({
    name: 'Chronograph Multi-View',
    sku: 'LS-MV-01',
    sellingPrice: 19500,
    stockQuantity: 3,
    imageUrls: [
      'https://example.supabase.co/watch-front.png',
      'https://example.supabase.co/watch-back.png',
      'https://example.supabase.co/watch-front.png', // Duplicate deduped
    ],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.imageUrls.length, 2);
  assert.equal(valid.data.mainImageUrl, 'https://example.supabase.co/watch-front.png');

  // Exceeding 20 photos rejected
  const tooMany = validateProductInput({
    name: 'Too Many Photos',
    sku: 'LS-MV-02',
    sellingPrice: 19500,
    stockQuantity: 3,
    imageUrls: Array.from({ length: 21 }, (_, i) => `https://example.supabase.co/p-${i}.png`),
  });
  assert.equal(tooMany.ok, false);

  // Unsafe URL in gallery rejected
  const unsafe = validateProductInput({
    name: 'Bad Gallery',
    sku: 'LS-MV-03',
    sellingPrice: 19500,
    stockQuantity: 3,
    imageUrls: ['https://example.supabase.co/ok.png', 'javascript:alert(1)'],
  });
  assert.equal(unsafe.ok, false);

  // mapSupabaseProduct sorts primary first, then display_order ascending
  const mapped = mapSupabaseProduct({
    id: 'multi-1',
    name: 'Multi View Watch',
    slug: 'multi-view-watch',
    sku: 'LS-MV-01',
    selling_price: 19500,
    main_image_url: 'https://example.supabase.co/front.png',
    product_images: [
      { image_url: 'https://example.supabase.co/clasp.png', display_order: 2, is_primary: false },
      { image_url: 'https://example.supabase.co/front.png', display_order: 1, is_primary: true },
      { image_url: 'https://example.supabase.co/side.png', display_order: 1, is_primary: false },
    ],
  });
  assert.deepEqual(mapped.images, [
    'https://example.supabase.co/front.png',
    'https://example.supabase.co/side.png',
    'https://example.supabase.co/clasp.png',
  ]);
  assert.equal(mapped.image, 'https://example.supabase.co/front.png');
});

test('Visitor & product tracking aggregation: counts visits per person/product, detects hot leads, and exports safe CSV', () => {
  assert.equal(formatDurationCompact(45), '45s');
  assert.equal(formatDurationCompact(135), '2m 15s');

  const sampleRows = [
    {
      id: '1',
      visitor_id: 'v_abc12345',
      user_id: 'user-1',
      viewer_name: 'Aarav Mehta',
      viewer_email: 'aarav@example.com',
      product_id: 'watch-gold',
      product_title: 'Aurelia 18K Gold Skeleton',
      product_price: 32500,
      event_type: 'product_view',
      duration_seconds: 65,
      device_type: 'mobile',
      referrer_host: 'instagram.com',
      viewed_at: '2026-11-28T01:00:00Z',
    },
    {
      id: '2',
      visitor_id: 'v_abc12345',
      user_id: 'user-1',
      viewer_name: 'Aarav Mehta',
      viewer_email: 'aarav@example.com',
      product_id: 'watch-gold',
      product_title: 'Aurelia 18K Gold Skeleton',
      product_price: 32500,
      event_type: 'product_view',
      duration_seconds: 40,
      device_type: 'mobile',
      referrer_host: 'instagram.com',
      viewed_at: '2026-11-28T01:10:00Z',
    },
    {
      id: '3',
      visitor_id: 'v_abc12345',
      user_id: 'user-1',
      viewer_name: 'Aarav Mehta',
      viewer_email: 'aarav@example.com',
      product_id: 'watch-gold',
      product_title: 'Aurelia 18K Gold Skeleton',
      product_price: 32500,
      event_type: 'add_to_cart',
      duration_seconds: 0,
      device_type: 'mobile',
      referrer_host: 'instagram.com',
      viewed_at: '2026-11-28T01:11:00Z',
    },
    {
      id: '4',
      visitor_id: 'v_guest999',
      user_id: null,
      viewer_name: null,
      viewer_email: null,
      product_id: 'watch-silver',
      product_title: 'Sovereign Silver Skeleton',
      product_price: 14800,
      event_type: 'product_view',
      duration_seconds: 15,
      device_type: 'desktop',
      referrer_host: 'google.com',
      viewed_at: '2026-11-28T01:05:00Z',
    },
  ];

  const { summary, people, products } = aggregateProductViews(sampleRows);
  assert.equal(summary.totalProductViews, 3);
  assert.equal(summary.uniquePeople, 2);
  assert.equal(summary.identifiedPeople, 1);
  assert.equal(summary.hotLeadsCount, 1);
  assert.equal(summary.avgDwellSeconds, 40);

  // Aarav should be first (hot lead) with 2 visits + 105s dwell + addedToCart
  assert.equal(people[0].name, 'Aarav Mehta');
  assert.equal(people[0].isHotLead, true);
  assert.equal(people[0].products[0].visitCount, 2);
  assert.equal(people[0].products[0].totalDurationSeconds, 105);
  assert.equal(people[0].products[0].addedToCart, true);

  // Guest visitor tracked cleanly
  assert.equal(people[1].isIdentified, false);
  assert.equal(people[1].products[0].visitCount, 1);

  // Product summary ranks watch-gold first with 1 repeat viewer
  assert.equal(products[0].productId, 'watch-gold');
  assert.equal(products[0].totalViews, 2);
  assert.equal(products[0].repeatViewers, 1);
  assert.equal(products[0].addToCartCount, 1);

  const csv = buildTrackingCsv(people);
  assert.ok(csv.includes('Person,Email,Phone,Account Type'));
  assert.ok(csv.includes('Aarav Mehta,aarav@example.com'));
  assert.ok(csv.includes('Aurelia 18K Gold Skeleton,2,105,Yes,No'));
});

test('Catalog hygiene & copy integrity: clears demo items by default, fixes Masserati & gold PVD, unifies 2-year warranty, prevents mid-word pill truncation', () => {
  // Storefront starts clean with zero hardcoded demo products
  assert.equal(PRODUCTS.length, 0);

  // Copy normalization fixes Masserati, solid gold, and warranty inconsistencies
  assert.equal(normalizeCatalogCopy('Masserati Edition'), 'Maserati Edition');
  assert.equal(normalizeCatalogCopy('18K Solid Yellow Gold'), '18K Gold PVD 316L Steel');
  assert.equal(normalizeCatalogCopy('5-year international warranty'), '2-year mechanical warranty');

  // Untruncated PDP variant pill labels never cut words in half
  const pill = buildCleanEditionLabel(
    'Precision automatic chronograph with openworked skeleton architecture and sapphire crystal'
  );
  assert.ok(pill.length <= 34);
  assert.equal(pill.endsWith(' '), false);
  assert.equal(pill, 'Precision automatic chronograph');

  // Requires valid active rows with positive price and an image
  const badRows = [
    {
      id: 'b1',
      name: 'Inactive Watch',
      status: 'inactive',
      selling_price: 18500,
      main_image_url: 'https://example.supabase.co/x.png',
    },
    {
      id: 'b2',
      name: 'Zero Price Item',
      selling_price: 0,
      main_image_url: 'https://example.supabase.co/p.png',
    },
    {
      id: 'b5',
      name: 'Blank Card Watch',
      selling_price: 18500,
      main_image_url: '',
    },
  ];

  for (const row of badRows) {
    assert.equal(
      isEligibleStorefrontProduct(row),
      false,
      `Expected ineligible item ${row.name} to be filtered out`
    );
  }

  assert.equal(
    isEligibleStorefrontProduct({
      id: 'ok-1',
      name: 'Atelier Tourbillon Steel',
      selling_price: 22500,
      categories: { name: 'Mechanical Skeleton' },
      main_image_url: 'https://example.supabase.co/atelier.png',
    }),
    true
  );

  // Active Supabase products below ₹5,000 and across admin-defined brands/categories remain visible
  assert.equal(
    isEligibleStorefrontProduct({
      id: 'ok-2',
      name: 'Drive de Cartier collection',
      brand: 'Cartier',
      selling_price: 1849,
      categories: { name: "Men's Watches" },
      main_image_url: 'https://example.supabase.co/cartier.webp',
    }),
    true
  );
});

test('SEO metadata, schema & sitemap: index.html has concise title, description, canonical, OG tags, JSON-LD, and valid sitemap/robots', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  assert.ok(titleMatch && titleMatch[1].length <= 60, 'Title should stay concise (<= 60 chars)');
  assert.ok(/<meta\s[^>]*name="description"\s[^>]*content="[^"]{50,165}"/i.test(html));
  assert.ok(/<link\s[^>]*rel="canonical"\s[^>]*href="https:\/\/luxestore\.rz\.pe\/"/i.test(html));
  assert.ok(/<meta\s[^>]*property="og:title"\s[^>]*content="[^"]+"/i.test(html));
  assert.ok(/<meta\s[^>]*property="og:image"\s[^>]*content="https:\/\/luxestore\.rz\.pe\/hero-collection\.jpg"/i.test(html));

  const ldMatch = html.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  assert.ok(ldMatch, 'Expected structured data JSON-LD script block');
  const ldJson = JSON.parse(ldMatch[1]);
  assert.equal(ldJson['@context'], 'https://schema.org');
  assert.ok(Array.isArray(ldJson['@graph']) && ldJson['@graph'].length >= 2);

  const xml = fs.readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(xml.includes('<loc>https://luxestore.rz.pe/</loc>'));
  assert.ok(xml.includes('<loc>https://luxestore.rz.pe/collection</loc>'));
  assert.ok(xml.trim().endsWith('</urlset>'));

  const robots = fs.readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
  assert.ok(robots.includes('Sitemap: https://luxestore.rz.pe/sitemap.xml'));
});

test('Product video support: validates video URLs safely and maps video_url on catalog products', () => {
  const validWithVideo = validateProductInput({
    name: 'Tourbillon Video Edition',
    brand: 'Luxe Store',
    sku: 'LS-VID-01',
    sellingPrice: 28500,
    stockQuantity: 3,
    imageUrls: ['https://example.supabase.co/watch.png'],
    videoUrl: 'https://example.supabase.co/storage/v1/object/public/product-videos/catalog/watch.mp4',
  });
  assert.equal(validWithVideo.ok, true);
  assert.equal(
    validWithVideo.data.videoUrl,
    'https://example.supabase.co/storage/v1/object/public/product-videos/catalog/watch.mp4'
  );

  const badSchemeVideo = validateProductInput({
    name: 'Tourbillon Video Edition',
    brand: 'Luxe Store',
    sku: 'LS-VID-02',
    sellingPrice: 28500,
    stockQuantity: 3,
    imageUrls: ['https://example.supabase.co/watch.png'],
    videoUrl: 'javascript:alert(1)',
  });
  assert.equal(badSchemeVideo.ok, false);

  const overlongVideo = validateProductInput({
    name: 'Tourbillon Video Edition',
    brand: 'Luxe Store',
    sku: 'LS-VID-03',
    sellingPrice: 28500,
    stockQuantity: 3,
    imageUrls: ['https://example.supabase.co/watch.png'],
    videoUrl: `https://example.supabase.co/video.mp4?token=${'a'.repeat(480)}`,
  });
  assert.equal(overlongVideo.ok, false);

  const mapped = mapSupabaseProduct({
    id: 'db-vid-1',
    name: 'Tourbillon Video Edition',
    slug: 'tourbillon-video-edition',
    selling_price: 28500,
    main_image_url: 'https://example.supabase.co/watch.png',
    video_url: 'https://example.supabase.co/video.mp4',
  });
  assert.equal(mapped.videoUrl, 'https://example.supabase.co/video.mp4');

  const mappedUnsafe = mapSupabaseProduct({
    id: 'db-vid-2',
    name: 'Unsafe Video Edition',
    slug: 'unsafe-video-edition',
    selling_price: 28500,
    main_image_url: 'https://example.supabase.co/watch.png',
    video_url: 'javascript:alert(1)',
  });
  assert.equal(mappedUnsafe.videoUrl, null);
});

test('AI Google Lens autofill: sanitizes extracted fields, blocks unsafe links, and never populates selling price', () => {
  const lensUrl = buildGoogleLensSearchUrl('https://example.supabase.co/watch.png');
  assert.equal(
    lensUrl,
    'https://lens.google.com/uploadbyurl?url=https%3A%2F%2Fexample.supabase.co%2Fwatch.png'
  );
  assert.equal(buildGoogleLensSearchUrl('javascript:alert(1)'), '');
  assert.equal(buildGoogleLensSearchUrl('/watch.png'), '');

  const normalized = normalizeLensAutofillResult(
    {
      provider: 'Google Lens + Gemini Vision',
      product: {
        name: 'Tissot PRX <script>alert(1)</script> Powermatic 80',
        brand: 'Tissot',
        category_slug: 'mechanical-skeleton',
        short_description: '40mm Brushed 316L Steel Automatic',
        full_description:
          'Swiss automatic wristwatch with integrated bracelet and sapphire crystal.\n\nCraftsmanship:\n• Movement: Powermatic 80 <script>x</script>',
        specifications: ['Movement: Automatic', 'Top Notes: Cardamom, Pink Peppercorn, Violet Leaf'],
        confidence: 'high',
        selling_price: 99999,
      },
      matches: [
        {
          title: 'Tissot Official PRX',
          source: 'tissotwatches.com',
          link: 'https://www.tissotwatches.com/prx',
        },
        {
          title: 'Bad link',
          source: 'evil',
          link: 'javascript:alert(1)',
        },
      ],
    },
    [{ id: 'cat-mech', slug: 'mechanical-skeleton', name: 'Mechanical Skeleton' }]
  );

  assert.equal(normalized.name.includes('<'), false);
  assert.equal(normalized.brand, 'Tissot');
  assert.equal(normalized.categoryId, 'cat-mech');
  assert.equal(normalized.fullDescription.includes('\n\n'), true);
  assert.equal(normalized.fullDescription.includes('<'), false);
  assert.equal(
    normalized.specsText,
    'Movement: Automatic\nTop Notes: Cardamom, Pink Peppercorn, Violet Leaf'
  );
  assert.equal(normalized.matches[0].link, 'https://www.tissotwatches.com/prx');
  assert.equal(normalized.matches[1].link, '');
  assert.equal('sellingPrice' in normalized, false);

  const fragranceValidated = validateProductInput({
    name: 'Stronger With You',
    sku: 'LS-SWY-100',
    sellingPrice: 7500,
    stockQuantity: 4,
    fullDescription: 'Warm fougere fragrance.\n\nTop Notes: Cardamom, Pink Peppercorn.',
    specsText: 'Top Notes: Cardamom, Pink Peppercorn, Violet Leaf\nBase Notes: Vanilla, Chestnut',
  });
  assert.equal(fragranceValidated.ok, true);
  assert.equal(fragranceValidated.data.specs.length, 2);
  assert.equal(
    fragranceValidated.data.specs[0],
    'Top Notes: Cardamom, Pink Peppercorn, Violet Leaf'
  );
  assert.equal(fragranceValidated.data.fullDescription.includes('\n\n'), true);
});

test('Collection filters: extracts categories & sorted brands cleanly and filters catalog items', () => {
  const sampleItems = [
    { id: '1', category: "Men's Watches", brand: 'Rolex' },
    { id: '2', category: "Men's Watches", brand: 'Omega' },
    { id: '3', category: 'Perfumes', brand: 'Giorgio Armani' },
    { id: '4', category: 'Perfumes', brand: 'Tom Ford' },
  ];

  assert.deepEqual(extractCategoryOptions(sampleItems), ['All', "Men's Watches", 'Perfumes']);
  assert.deepEqual(extractBrandOptions(sampleItems, 'All'), [
    'All',
    'Giorgio Armani',
    'Omega',
    'Rolex',
    'Tom Ford',
  ]);
  assert.deepEqual(extractBrandOptions(sampleItems, 'Perfumes'), [
    'All',
    'Giorgio Armani',
    'Tom Ford',
  ]);
  assert.deepEqual(
    filterCatalogProducts(sampleItems, { category: 'All', brand: 'Giorgio Armani' }).map((p) => p.id),
    ['3']
  );
  assert.deepEqual(
    filterCatalogProducts(sampleItems, { category: "Men's Watches", brand: 'Rolex' }).map((p) => p.id),
    ['1']
  );
});

test('Discord category webhooks: enforces strict HTTPS Discord webhook URLs and blocks SSRF/XSS', () => {
  const validHook =
    'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdef';
  assert.equal(isValidDiscordWebhookUrl(validHook), true);
  assert.equal(
    isValidDiscordWebhookUrl(
      'https://discordapp.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdef'
    ),
    true
  );

  // Reject HTTP, internal SSRF targets, query params, and malformed paths
  assert.equal(isValidDiscordWebhookUrl('http://discord.com/api/webhooks/123456789012345678/token_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), false);
  assert.equal(isValidDiscordWebhookUrl('https://evil.example.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdef'), false);
  assert.equal(isValidDiscordWebhookUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isValidDiscordWebhookUrl(`${validHook}?wait=true`), false);

  const okSaved = validateDiscordWebhookInput({
    categoryId: 'cat-perfumes',
    webhookUrl: `${validHook}/`,
    isEnabled: true,
  });
  assert.equal(okSaved.ok, true);
  assert.equal(okSaved.remove, false);
  assert.equal(okSaved.data.webhook_url, validHook);

  const cleared = validateDiscordWebhookInput({
    categoryId: 'cat-perfumes',
    webhookUrl: '   ',
    isEnabled: false,
  });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.remove, true);

  assert.equal(
    validateDiscordWebhookInput({
      categoryId: 'cat-perfumes',
      webhookUrl: 'https://evil.com/webhook',
      isEnabled: true,
    }).ok,
    false
  );
});

test('Detailed visitor tracking: detects OS/Instagram browser, builds funnel, scores intent, and keeps journey events out of products', () => {
  assert.deepEqual(
    parseUserAgentDetails('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Instagram 320.0.0.0'),
    { osName: 'Android', browserName: 'Instagram App' }
  );
  assert.deepEqual(
    parseUserAgentDetails('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Version/17.4 Mobile/15E148 Safari/604.1'),
    { osName: 'iOS', browserName: 'Safari' }
  );
  assert.equal(formatTrafficSourceLabel('l.instagram.com'), 'Instagram');
  assert.equal(formatTrafficSourceLabel('internal', 'ig'), 'Instagram');

  const rows = [
    {
      id: 'ev-1',
      visitor_id: 'v_ig_guest_01',
      session_id: 's_sess_1',
      product_id: 'page:collection',
      product_title: 'Collection Catalog',
      event_type: 'page_view',
      device_type: 'mobile',
      os_name: 'Android',
      browser_name: 'Instagram App',
      screen_size: '390x844',
      timezone_name: 'Asia/Kolkata',
      language_code: 'en-IN',
      entry_referrer: 'l.instagram.com',
      page_path: '/collection',
      viewed_at: '2026-12-19T08:00:00Z',
    },
    {
      id: 'ev-2',
      visitor_id: 'v_ig_guest_01',
      session_id: 's_sess_1',
      product_id: 'filter:brand:Michael Kors',
      product_title: 'Brand: Michael Kors',
      event_type: 'filter_change',
      device_type: 'mobile',
      os_name: 'Android',
      browser_name: 'Instagram App',
      entry_referrer: 'l.instagram.com',
      page_path: '/collection',
      viewed_at: '2026-12-19T08:00:10Z',
    },
    {
      id: 'ev-3',
      visitor_id: 'v_ig_guest_01',
      session_id: 's_sess_1',
      product_id: 'mk-runway-1',
      product_title: 'Michael Kors Runway Blue',
      product_price: 2999,
      event_type: 'product_view',
      duration_seconds: 55,
      device_type: 'mobile',
      os_name: 'Android',
      browser_name: 'Instagram App',
      entry_referrer: 'l.instagram.com',
      page_path: '/product/mk-runway-1',
      viewed_at: '2026-12-19T08:00:25Z',
    },
    {
      id: 'ev-4',
      visitor_id: 'v_ig_guest_01',
      session_id: 's_sess_1',
      product_id: 'mk-runway-1',
      product_title: 'Michael Kors Runway Blue',
      event_type: 'media_interact',
      device_type: 'mobile',
      metadata: { slide_index: 2, total_slides: 5, media_type: 'image' },
      viewed_at: '2026-12-19T08:00:35Z',
    },
    {
      id: 'ev-5',
      visitor_id: 'v_ig_guest_01',
      session_id: 's_sess_1',
      product_id: 'mk-runway-1',
      product_title: 'Michael Kors Runway Blue',
      event_type: 'add_to_cart',
      device_type: 'mobile',
      viewed_at: '2026-12-19T08:01:05Z',
    },
    {
      id: 'ev-6',
      visitor_id: 'v_ig_guest_01',
      session_id: 's_sess_1',
      product_id: 'support:whatsapp',
      product_title: 'WhatsApp Support',
      event_type: 'support_click',
      device_type: 'mobile',
      viewed_at: '2026-12-19T08:01:20Z',
    },
  ];

  const { summary, people, products } = aggregateProductViews(rows);
  assert.equal(summary.totalEvents, 6);
  assert.equal(summary.totalProductViews, 1);
  assert.equal(summary.totalSessions, 1);
  assert.equal(summary.totalMediaInteractions, 1);
  assert.equal(summary.totalSupportClicks, 1);
  assert.equal(summary.topSources[0].label, 'Instagram');
  assert.equal(summary.topFilters[0].label, 'Brand: Michael Kors');
  assert.equal(products.length, 1);
  assert.equal(products[0].mediaInteractCount, 1);
  assert.equal(products[0].bagRate, 100);

  assert.equal(people.length, 1);
  assert.equal(people[0].sourceLabel, 'Instagram');
  assert.equal(people[0].osName, 'Android');
  assert.equal(people[0].browserName, 'Instagram App');
  assert.equal(people[0].intentTier, 'Hot Lead');
  assert.ok(people[0].intentScore >= 60);
  assert.equal(people[0].timeline.length, 6);
  assert.deepEqual(people[0].filtersUsed, ['Brand: Michael Kors']);

  const csv = buildTrackingCsv(people);
  assert.ok(csv.includes('Sessions,Intent Score,OS,Browser'));
  assert.ok(csv.includes('Instagram'));
  assert.ok(csv.includes('Instagram App'));
});

test('Detailed Products & Stock summary: calculates stock valuation, category breakdown, engagement, and safe CSV export', () => {
  assert.equal(getDiscountPercent(3000, 4000), 25);
  assert.equal(getDiscountPercent(3000, 2500), 0);

  const sampleCatalog = [
    {
      id: 'p1',
      name: 'Michael Kors Runway Blue',
      sku: 'MK-01',
      brand: 'Michael Kors',
      category_id: 'cat-ladies',
      categories: { id: 'cat-ladies', name: "Ladies' Watches" },
      status: 'active',
      selling_price: 3000,
      original_price: 4000,
      total_sold: 4,
      main_image_url: 'https://example.com/1.jpg',
      video_url: 'https://example.com/v1.mp4',
      product_images: [
        { image_url: 'https://example.com/1.jpg' },
        { image_url: 'https://example.com/2.jpg' },
      ],
      inventory: [{ available_quantity: 5, reserved_quantity: 1, low_stock_threshold: 2, stock_status: 'in_stock' }],
    },
    {
      id: 'p2',
      name: 'Aventus Elixir',
      sku: 'CREED-01',
      brand: 'Creed',
      category_id: 'cat-perfume',
      categories: { id: 'cat-perfume', name: 'Perfumes' },
      status: 'inactive',
      selling_price: 2500,
      original_price: null,
      total_sold: 0,
      main_image_url: 'https://example.com/p.jpg',
      video_url: null,
      product_images: [],
      inventory: [{ available_quantity: 0, reserved_quantity: 0, low_stock_threshold: 2, stock_status: 'out_of_stock' }],
    },
  ];

  const views = [
    { product_id: 'p1', event_type: 'product_view' },
    { product_id: 'p1', event_type: 'lookbook_focus' },
    { product_id: 'p1', event_type: 'add_to_cart' },
    { product_id: 'page:home', event_type: 'page_view' },
  ];

  const txs = [
    { id: 'tx1', product_id: 'p1', transaction_type: 'restock', quantity_change: 5, previous_quantity: 0, new_quantity: 5 },
  ];

  const res = summarizeAdminCatalog(sampleCatalog, views, txs);
  assert.equal(res.kpis.totalProducts, 2);
  assert.equal(res.kpis.activeProducts, 1);
  assert.equal(res.kpis.draftProducts, 1);
  assert.equal(res.kpis.totalUnitsAvailable, 5);
  assert.equal(res.kpis.totalUnitsReserved, 1);
  assert.equal(res.kpis.totalInventoryValue, 15000);
  assert.equal(res.kpis.outOfStockCount, 1);
  assert.equal(res.kpis.withVideoCount, 1);
  assert.equal(res.kpis.missingMediaCount, 1);
  assert.equal(res.categories.length, 2);
  assert.deepEqual(res.brands, ['Creed', 'Michael Kors']);
  assert.equal(res.engagementByProductId.get('p1').views, 2);
  assert.equal(res.engagementByProductId.get('p1').bagAdds, 1);
  assert.equal(res.transactionsByProductId.get('p1').length, 1);

  const invCsv = buildInventoryCsv(sampleCatalog, views);
  assert.ok(invCsv.includes('Product Name,SKU,Brand,Category,Status,Selling Price (INR)'));
  assert.ok(invCsv.includes('MK-01,Michael Kors'));
  assert.ok(invCsv.includes('25%,5,1,2,in_stock,15000,4,2,Yes,2,1'));
});

test('Categories directory: builds category summaries with slugs, counts, min price, and resolves category slug cleanly', () => {
  assert.equal(slugifyCategory("Men's Watches"), 'mens-watches');
  assert.equal(slugifyCategory("Ladies' Watches"), 'ladies-watches');

  const items = [
    { id: 'w1', category: "Men's Watches", categorySlug: 'mens-watches', brand: 'Rolex', price: 2999, image: 'https://example.com/1.jpg' },
    { id: 'w2', category: "Men's Watches", categorySlug: 'mens-watches', brand: 'Omega', price: 1999, image: 'https://example.com/2.jpg' },
    { id: 'p1', category: 'Perfumes', categorySlug: 'perfumes', brand: 'Creed', price: 2499, image: 'https://example.com/3.jpg' },
  ];

  const summaries = extractCategorySummaries(items);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].name, "Men's Watches");
  assert.equal(summaries[0].slug, 'mens-watches');
  assert.equal(summaries[0].count, 2);
  assert.equal(summaries[0].minPrice, 1999);
  assert.deepEqual(summaries[0].brandsPreview, ['Rolex', 'Omega']);
  assert.equal(resolveCategoryNameBySlug(items, 'mens-watches'), "Men's Watches");
  assert.equal(resolveCategoryNameBySlug(items, 'perfumes'), 'Perfumes');
  assert.equal(resolveCategoryNameBySlug(items, 'all'), 'All');
});






