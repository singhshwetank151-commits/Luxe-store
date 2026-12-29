import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOTHING_SIZE_OPTIONS,
  SHOE_SIZE_OPTIONS,
  isClothingProduct,
  isShoeProduct,
  mapSupabaseProduct,
} from '../src/data/catalog.js';
import {
  buildOrdersCsv,
  calculateAuthoritativeCartTotals,
  parseVariantOptionsInput,
  sanitizeCartItems,
  validateCategoryInput,
  validateCategoryOptionsInput,
} from '../src/lib/security.js';

const SHOE_ROW = {
  id: 'shoe-001',
  name: "Nike Air Force 1 Mid '07 White",
  slug: 'nike-air-force-1-mid-07-white',
  sku: 'LS-NIKEAF-101',
  category_id: 'cat-shoes',
  brand: 'Nike',
  short_description: 'Crisp white leather high-top sneaker',
  full_description: 'Classic mid-top basketball sneaker.',
  selling_price: 2999,
  original_price: 4999,
  main_image_url: 'https://example.com/shoe.jpg',
  status: 'active',
  categories: { id: 'cat-shoes', name: 'Shoes', slug: 'shoes' },
  inventory: { available_quantity: 5, stock_status: 'in_stock' },
  product_images: [{ image_url: 'https://example.com/shoe.jpg', display_order: 0, is_primary: true }],
  product_specifications: [],
};

const WATCH_ROW = {
  id: 'watch-001',
  name: 'Rado Centrix Chronograph',
  slug: 'rado-centrix-chronograph',
  sku: 'LS-RADOC-201',
  category_id: 'cat-watches',
  brand: 'Rado',
  short_description: '40mm ceramic bracelet watch',
  selling_price: 1999,
  main_image_url: 'https://example.com/watch.jpg',
  status: 'active',
  categories: { id: 'cat-watches', name: "Men's Watches", slug: 'mens-watches' },
  inventory: { available_quantity: 5, stock_status: 'in_stock' },
  product_images: [],
  product_specifications: [],
};

test('Shoe sizes: provides 40/6 through 44/10 variants for Shoes and keeps non-shoes single-edition', () => {
  assert.deepEqual(SHOE_SIZE_OPTIONS, ['40/6', '41/7', '42/8', '43/9', '44/10']);
  assert.equal(isShoeProduct(SHOE_ROW), true);
  assert.equal(isShoeProduct(WATCH_ROW), false);

  const shoe = mapSupabaseProduct(SHOE_ROW);
  assert.equal(shoe.isShoe, true);
  assert.equal(shoe.variants.length, 5);
  assert.deepEqual(
    shoe.variants.map((v) => v.size),
    ['40/6', '41/7', '42/8', '43/9', '44/10']
  );
  assert.deepEqual(
    shoe.variants.map((v) => v.label),
    ['Size 40/6', 'Size 41/7', 'Size 42/8', 'Size 43/9', 'Size 44/10']
  );

  const watch = mapSupabaseProduct(WATCH_ROW);
  assert.equal(watch.isShoe, false);
  assert.equal(watch.variants.length, 1);
  assert.equal(watch.variants[0].id, 'LS-RADOC-201');
});

test('Shoe sizes: cart preserves distinct selected sizes and orders CSV includes variant_label_snapshot', () => {
  const shoe = mapSupabaseProduct(SHOE_ROW);
  const lookup = (id) => (id === shoe.id ? shoe : null);

  const rawCart = [
    { productId: shoe.id, variantId: `${shoe.sku}::opt-42-8`, quantity: 1, price: 2999 },
    { productId: shoe.id, variantId: `${shoe.sku}::opt-44-10`, quantity: 2, price: 2999 },
  ];

  const clean = sanitizeCartItems(rawCart, lookup);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].variantLabel, 'Size 42/8');
  assert.equal(clean[1].variantLabel, 'Size 44/10');

  const quote = calculateAuthoritativeCartTotals(clean, lookup);
  assert.equal(quote.ok, true);
  assert.equal(quote.itemCount, 3);
  assert.equal(quote.total, 8997);

  const csv = buildOrdersCsv([
    {
      order_number: 'TS-20261228-ABCD',
      created_at: '2026-12-28T11:00:00Z',
      final_amount: 2999,
      payment_method: 'upi_qr',
      payment_status: 'pending_payment',
      delivery_status: 'pending_payment',
      order_items: [
        {
          product_name_snapshot: shoe.title,
          sku_snapshot: shoe.sku,
          variant_label_snapshot: 'Size 42/8',
          quantity: 1,
        },
      ],
    },
  ]);
  assert.match(csv, /Nike Air Force 1 Mid '07 White \(Size 42\/8\) x1/);
});

test('Clothing & custom category options: provides S-XXL for Clothing and respects DB category variant_options', () => {
  assert.deepEqual(CLOTHING_SIZE_OPTIONS, ['S', 'M', 'L', 'XL', 'XXL']);

  const clothingRow = {
    id: 'cloth-001',
    name: 'Ralph Lauren Polo Jacket',
    slug: 'ralph-lauren-polo-jacket',
    sku: 'LS-RLPOLO-301',
    category_id: 'cat-clothing',
    brand: 'Ralph Lauren',
    short_description: 'Tailored cotton zip jacket',
    selling_price: 2499,
    main_image_url: 'https://example.com/jacket.jpg',
    status: 'active',
    categories: {
      id: 'cat-clothing',
      name: 'Clothing',
      slug: 'clothing',
      variant_label: 'Select Size',
      variant_options: ['S', 'M', 'L', 'XL', 'XXL'],
    },
    inventory: { available_quantity: 5, stock_status: 'in_stock' },
    product_images: [],
    product_specifications: [],
  };

  assert.equal(isClothingProduct(clothingRow), true);
  const cloth = mapSupabaseProduct(clothingRow);
  assert.equal(cloth.variantLabel, 'Select Size');
  assert.deepEqual(
    cloth.variants.map((v) => v.size),
    ['S', 'M', 'L', 'XL', 'XXL']
  );
  assert.deepEqual(
    cloth.variants.map((v) => v.label),
    ['Size S', 'Size M', 'Size L', 'Size XL', 'Size XXL']
  );

  // Upcoming custom category with non-size options (e.g. Ring Size or Capacity)
  const customRow = {
    ...clothingRow,
    id: 'ring-001',
    name: 'Signet Ring',
    sku: 'LS-RING-100',
    categories: {
      id: 'cat-rings',
      name: 'Rings',
      slug: 'rings',
      variant_label: 'Ring Finish',
      variant_options: ['18K Gold', 'Sterling Silver', 'Rose Gold'],
    },
  };
  const custom = mapSupabaseProduct(customRow);
  assert.equal(custom.variantLabel, 'Ring Finish');
  assert.deepEqual(
    custom.variants.map((v) => v.label),
    ['18K Gold', 'Sterling Silver', 'Rose Gold']
  );

  // Category option validation & deduplication
  assert.deepEqual(parseVariantOptionsInput('S, M, s, L, XL, XXL'), ['S', 'M', 'L', 'XL', 'XXL']);
  const optVal = validateCategoryOptionsInput({
    variantLabel: 'Select Size <script>',
    variantOptions: '40/6, 41/7, 42/8',
  });
  assert.equal(optVal.data.variant_label, 'Select Size script');
  assert.deepEqual(optVal.data.variant_options, ['40/6', '41/7', '42/8']);

  const newCat = validateCategoryInput(
    {
      name: 'Rings',
      variantLabel: 'Ring Size',
      variantOptions: '7, 8, 9, 10',
    },
    []
  );
  assert.equal(newCat.ok, true);
  assert.equal(newCat.data.variant_label, 'Ring Size');
  assert.deepEqual(newCat.data.variant_options, ['7', '8', '9', '10']);
});
