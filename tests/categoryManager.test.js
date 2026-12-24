import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCategoryInput } from '../src/lib/security.js';

const EXISTING = [
  { id: 'cat-1', name: "Men's Watches", slug: 'mens-watches', display_order: 4, is_active: true },
  { id: 'cat-2', name: 'Gift Set', slug: 'gift-set', display_order: 9, is_active: true },
];

test('validateCategoryInput creates clean slug, auto-order, and strips angle brackets', () => {
  const res = validateCategoryInput(
    {
      name: '  Travel <>Cases  ',
      description: '<b>Curated</b> leather watch rolls and trays.',
    },
    EXISTING
  );

  assert.equal(res.ok, true);
  assert.equal(res.data.name, 'Travel Cases');
  assert.equal(res.data.slug, 'travel-cases');
  assert.equal(res.data.display_order, 10);
  assert.equal(res.data.is_active, true);
  assert.equal(res.data.description, 'b Curated /b leather watch rolls and trays.');
});

test('validateCategoryInput rejects duplicate names (case-insensitive) and duplicate slugs', () => {
  const dupName = validateCategoryInput({ name: 'gift set' }, EXISTING);
  assert.equal(dupName.ok, false);
  assert.match(dupName.error, /already exists/i);

  const dupSlug = validateCategoryInput({ name: 'Luxury Boxes', slug: 'mens-watches' }, EXISTING);
  assert.equal(dupSlug.ok, false);
  assert.match(dupSlug.error, /already exists/i);
});

test('validateCategoryInput rejects reserved "all" slug, short names, and out-of-range order', () => {
  const reserved = validateCategoryInput({ name: 'All' }, EXISTING);
  assert.equal(reserved.ok, false);
  assert.match(reserved.error, /reserved/i);

  const shortName = validateCategoryInput({ name: 'A' }, EXISTING);
  assert.equal(shortName.ok, false);

  const badOrder = validateCategoryInput({ name: 'Cufflinks', displayOrder: '-2' }, EXISTING);
  assert.equal(badOrder.ok, false);
  assert.match(badOrder.error, /whole number/i);
});
