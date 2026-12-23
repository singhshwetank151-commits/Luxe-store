import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SEARCH_QUERY_LENGTH,
  matchesProductSearch,
  sanitizeSearchQuery,
  scoreProductMatch,
  searchCatalogProducts,
} from '../src/lib/search.js';
import { filterCatalogProducts } from '../src/data/catalog.js';

const SAMPLE_PRODUCTS = [
  {
    id: 'p-1',
    sku: 'MK-RNW-01',
    title: 'Michael Kors Runway Pave Blue Dial',
    brand: 'Michael Kors',
    category: "Ladies' Watches",
    shortDescription: '38mm silver stainless steel bezel',
    description: 'Chronograph bracelet watch with blue sunburst dial.',
    specs: ['Case: 38mm Stainless Steel', 'Movement: Quartz Chronograph'],
    price: 2999,
  },
  {
    id: 'p-2',
    sku: 'ARM-SWY-100',
    title: 'Emporio Armani Stronger With You EDT',
    brand: 'Armani',
    category: 'Perfumes',
    shortDescription: '100ml warm spicy vanilla amber fragrance',
    description: 'Top notes cardamom and pink pepper.',
    specs: ['Volume: 100ml', 'Family: Aromatic Fougere'],
    price: 2499,
  },
  {
    id: 'p-3',
    sku: 'SEIKO-PRO-02',
    title: 'Seiko Prospex Automatic Diver',
    brand: 'Seiko',
    category: "Men's Watches",
    shortDescription: '42mm automatic diver watch',
    description: 'Mechanical watch with unidirectional ceramic bezel.',
    specs: ['Water Resistance: 200m', 'Crystal: Sapphire'],
    price: 4599,
  },
];

test('Catalog search: sanitizes HTML/control characters and bounds query length', () => {
  const dirty = '  <script>alert(1)</script>\n\tSeiko   diver  ';
  const cleaned = sanitizeSearchQuery(dirty);
  assert.equal(cleaned.includes('<'), false);
  assert.equal(cleaned.includes('>'), false);
  assert.match(cleaned, /Seiko diver/);

  const oversized = 'a'.repeat(500);
  assert.equal(sanitizeSearchQuery(oversized).length, MAX_SEARCH_QUERY_LENGTH);
});

test('Catalog search: supports multi-word AND matching across title, brand, SKU, and specs', () => {
  assert.equal(matchesProductSearch(SAMPLE_PRODUCTS[0], 'michael blue'), true);
  assert.equal(matchesProductSearch(SAMPLE_PRODUCTS[1], 'armani cardamom 100ml'), true);
  assert.equal(matchesProductSearch(SAMPLE_PRODUCTS[2], 'sapphire 200m'), true);
  assert.equal(matchesProductSearch(SAMPLE_PRODUCTS[2], 'seiko rose gold'), false);
});

test('Catalog search: ranks exact SKU and title matches ahead of partial description matches', () => {
  const bySku = searchCatalogProducts(SAMPLE_PRODUCTS, 'ARM-SWY-100');
  assert.equal(bySku.length, 1);
  assert.equal(bySku[0].id, 'p-2');

  const mixed = searchCatalogProducts(SAMPLE_PRODUCTS, 'watch');
  assert.ok(mixed.length >= 2);
  assert.ok(
    scoreProductMatch(SAMPLE_PRODUCTS[2], 'Seiko Prospex') >
      scoreProductMatch(SAMPLE_PRODUCTS[2], 'ceramic')
  );
});

test('Catalog search: filterCatalogProducts combines category, brand, and query cleanly', () => {
  const filtered = filterCatalogProducts(SAMPLE_PRODUCTS, {
    category: "Men's Watches",
    brand: 'Seiko',
    query: 'automatic',
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'p-3');

  const empty = filterCatalogProducts(SAMPLE_PRODUCTS, {
    category: 'Perfumes',
    brand: 'All',
    query: 'automatic',
  });
  assert.equal(empty.length, 0);
});

test('Catalog search: immune to ReDoS-style pathological queries', () => {
  const evilQuery = `${'('.repeat(40)}a+)+$`;
  const start = performance.now();
  const res = searchCatalogProducts(SAMPLE_PRODUCTS, evilQuery);
  const elapsed = performance.now() - start;
  assert.equal(Array.isArray(res), true);
  assert.ok(elapsed < 50);
});
