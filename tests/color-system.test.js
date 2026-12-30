import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findProductVariant,
  mapSupabaseProduct,
  resolveColorGalleryImages,
  setLiveCatalogProducts,
} from '../src/data/catalog.js';
import {
  calculateAuthoritativeCartTotals,
  normalizeColorOptions,
  sanitizeCartItems,
  validateProductInput,
} from '../src/lib/security.js';
import {
  applyColorSeparationToQueueEntry,
  createBatchQueueEntry,
} from '../src/lib/batchQueue.js';

test('normalizeColorOptions sanitizes names, hex codes, unsafe URLs, and optional prices', () => {
  const cleaned = normalizeColorOptions([
    {
      name: '  Maroon <script>Red',
      hex: '#7c1',
      image_url: 'https://cdn.example.com/red-1.jpg',
      image_urls: ['https://cdn.example.com/red-1.jpg', 'javascript:alert(1)', 'https://cdn.example.com/red-2.jpg'],
      price: '469',
    },
    {
      name: 'maroon <script>red',
      hex: '#000000',
      image_url: 'https://cdn.example.com/dup.jpg',
    },
    {
      name: 'Ivory White',
      hex: 'bad-hex',
      image_url: 'https://cdn.example.com/white.jpg',
      price: 410,
      original_price: 699,
    },
  ]);

  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].name, 'Maroon script Red');
  assert.equal(cleaned[0].hex, '#77CC11');
  assert.deepEqual(cleaned[0].image_urls, [
    'https://cdn.example.com/red-1.jpg',
    'https://cdn.example.com/red-2.jpg',
  ]);
  assert.equal(cleaned[0].price, 469);
  assert.equal(cleaned[1].hex, '#F4EFE6');
  assert.equal(cleaned[1].price, 410);
  assert.equal(cleaned[1].original_price, 699);

  const prodValid = validateProductInput({
    name: 'Embroidered Kurti',
    brand: 'Luxe Store',
    sku: 'LS-KURTI-1',
    sellingPrice: 469,
    stockQuantity: 10,
    imageUrls: ['https://cdn.example.com/red-1.jpg'],
    colorOptions: cleaned,
  });
  assert.equal(prodValid.ok, true);
  assert.equal(prodValid.data.colorOptions.length, 2);
});

test('mapSupabaseProduct builds multi-color + size variants and resolves per-color gallery', () => {
  const row = {
    id: 'prod-kurti-1',
    name: 'Floral Embroidered Kurti',
    slug: 'floral-embroidered-kurti',
    sku: 'LS-KURTI-101',
    selling_price: 469,
    original_price: 699,
    main_image_url: 'https://cdn.example.com/red-1.jpg',
    video_url: 'https://cdn.example.com/kurti.mp4',
    status: 'active',
    categories: {
      id: 'cat-clothing',
      name: 'Clothing',
      slug: 'clothing',
      variant_label: 'Select Size',
      variant_options: ['S', 'M', 'L', 'XL'],
    },
    inventory: [{ available_quantity: 12, stock_status: 'in_stock' }],
    product_images: [
      { image_url: 'https://cdn.example.com/red-1.jpg', display_order: 0, is_primary: true },
      { image_url: 'https://cdn.example.com/black-1.jpg', display_order: 1, is_primary: false },
      { image_url: 'https://cdn.example.com/white-1.jpg', display_order: 2, is_primary: false },
      { image_url: 'https://cdn.example.com/chart.jpg', display_order: 3, is_primary: false },
    ],
    color_options: [
      {
        name: 'Maroon Red',
        hex: '#7C1424',
        image_url: 'https://cdn.example.com/red-1.jpg',
        image_urls: ['https://cdn.example.com/red-1.jpg'],
      },
      {
        name: 'Black',
        hex: '#18181B',
        image_url: 'https://cdn.example.com/black-1.jpg',
        image_urls: ['https://cdn.example.com/black-1.jpg'],
      },
      {
        name: 'Ivory White',
        hex: '#F4EFE6',
        image_url: 'https://cdn.example.com/white-1.jpg',
        image_urls: ['https://cdn.example.com/white-1.jpg'],
        price: 410,
      },
    ],
  };

  setLiveCatalogProducts([row]);
  const product = mapSupabaseProduct(row);

  assert.equal(product.colorOptions.length, 3);
  assert.deepEqual(product.sizeOptions, ['S', 'M', 'L', 'XL']);
  assert.equal(product.variants.length, 12);

  const whiteM = findProductVariant(product, {
    colorSlugOrName: 'ivory-white',
    sizeOrOptionValue: 'M',
  });
  assert.ok(whiteM);
  assert.equal(whiteM.label, 'Ivory White · Size M');
  assert.equal(whiteM.colorName, 'Ivory White');
  assert.equal(whiteM.price, 410);
  assert.equal(whiteM.image, 'https://cdn.example.com/white-1.jpg');

  const whiteGallery = resolveColorGalleryImages(product, product.colorOptions[2]);
  assert.deepEqual(whiteGallery, [
    'https://cdn.example.com/white-1.jpg',
    'https://cdn.example.com/chart.jpg',
  ]);

  // Cart & totals keep distinct color prices and reject tampered price
  const redS = findProductVariant(product, {
    colorSlugOrName: 'maroon-red',
    sizeOrOptionValue: 'S',
  });
  const sanitized = sanitizeCartItems([
    { productId: product.id, variantId: redS.id, quantity: 1, price: 1 },
    { productId: product.id, variantId: whiteM.id, quantity: 2, price: 9999 },
  ]);
  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].price, 469);
  assert.equal(sanitized[1].price, 410);
  assert.equal(sanitized[1].colorName, 'Ivory White');

  const totals = calculateAuthoritativeCartTotals(sanitized);
  assert.equal(totals.ok, true);
  assert.equal(totals.subtotal, 469 + 410 * 2);

  const tampered = calculateAuthoritativeCartTotals([
    { productId: product.id, variantId: whiteM.id, quantity: 1, price: 10 },
  ]);
  assert.equal(tampered.ok, false);
});

test('batchQueue preserves AI-separated colors when multiple colors are detected', () => {
  const entry = createBatchQueueEntry({
    imageUrls: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
    index: 1,
  });
  assert.deepEqual(entry.colorOptions, []);

  const updated = applyColorSeparationToQueueEntry(entry, {
    hasMultipleColors: true,
    colors: [
      {
        name: 'Red',
        hex: '#B91C1C',
        image_url: 'https://cdn.example.com/a.jpg',
        image_urls: ['https://cdn.example.com/a.jpg'],
      },
      {
        name: 'Black',
        hex: '#18181B',
        image_url: 'https://cdn.example.com/b.jpg',
        image_urls: ['https://cdn.example.com/b.jpg'],
      },
    ],
  });

  assert.equal(updated.colorOptions.length, 2);
  assert.equal(updated.colorOptions[0].name, 'Red');
});
