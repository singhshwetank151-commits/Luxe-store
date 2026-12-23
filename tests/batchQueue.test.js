import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAutofillToQueueEntry,
  createBatchQueueEntry,
  isQueueEntryPublishable,
  summarizeBatchQueue,
} from '../src/lib/batchQueue.js';

const CATEGORIES = [
  { id: 'cat-watches', name: "Men's Watches", slug: 'mens-watches' },
  { id: 'cat-perfumes', name: 'Perfumes', slug: 'perfumes' },
];

test('Batch queue: creates queued entry with uploaded photos and optional video', () => {
  const entry = createBatchQueueEntry({
    imageUrls: ['https://example.com/p1.jpg', 'https://example.com/p2.jpg'],
    videoUrl: 'https://example.com/v1.mp4',
    categories: CATEGORIES,
    stockQuantity: '8',
    postToDiscord: true,
    index: 1,
  });

  assert.equal(entry.aiStatus, 'queued');
  assert.equal(entry.publishStatus, 'draft');
  assert.equal(entry.sellingPrice, '');
  assert.equal(entry.imageUrls.length, 2);
  assert.equal(entry.videoUrl, 'https://example.com/v1.mp4');
  assert.equal(entry.stockQuantity, '8');
  assert.equal(entry.categoryId, 'cat-watches');
});

test('Batch queue: applies AI autofill without inventing selling price or clobbering manual fields', () => {
  const entry = createBatchQueueEntry({
    imageUrls: ['https://example.com/perfume.jpg'],
    categories: CATEGORIES,
    index: 2,
  });

  const filled = applyAutofillToQueueEntry(entry, {
    name: 'Dior Sauvage Elixir',
    brand: 'Dior',
    categoryId: 'cat-perfumes',
    shortDescription: '60ml concentrated spicy woody elixir',
    fullDescription: 'Top notes: Cinnamon, Nutmeg, Cardamom.\nBase notes: Sandalwood, Amber.',
    specsText: 'Brand: Dior\nVolume: 60ml\nConcentration: Elixir',
    provider: 'Gemini Vision',
    confidence: 'high',
  });

  assert.equal(filled.aiStatus, 'ready');
  assert.equal(filled.name, 'Dior Sauvage Elixir');
  assert.equal(filled.brand, 'Dior');
  assert.equal(filled.categoryId, 'cat-perfumes');
  assert.equal(filled.sellingPrice, '');
  assert.match(filled.sku, /^LS-DIORSA-\d{3}$/);

  const customEntry = {
    ...entry,
    name: 'Custom Dior Listing',
    sku: 'LS-CUSTOM-777',
  };
  const merged = applyAutofillToQueueEntry(customEntry, {
    name: 'AI Name Should Not Overwrite',
    brand: 'Dior',
    categoryId: 'cat-perfumes',
  });
  assert.equal(merged.name, 'Custom Dior Listing');
  assert.equal(merged.sku, 'LS-CUSTOM-777');
});

test('Batch queue: marks failed AI lookup cleanly while preserving uploaded media', () => {
  const entry = createBatchQueueEntry({
    imageUrls: ['https://example.com/blurry.jpg'],
    videoUrl: 'https://example.com/clip.mp4',
    categories: CATEGORIES,
    index: 3,
  });

  const failed = applyAutofillToQueueEntry(entry, null);
  assert.equal(failed.aiStatus, 'failed');
  assert.ok(failed.aiError.length > 0);
  assert.deepEqual(failed.imageUrls, ['https://example.com/blurry.jpg']);
  assert.equal(failed.videoUrl, 'https://example.com/clip.mp4');
});

test('Batch queue: publish eligibility requires valid selling price and summarizes counts accurately', () => {
  const analyzing = createBatchQueueEntry({
    imageUrls: ['https://example.com/a.jpg'],
    categories: CATEGORIES,
    index: 1,
  });
  const readyUnpriced = applyAutofillToQueueEntry(
    createBatchQueueEntry({
      imageUrls: ['https://example.com/b.jpg'],
      categories: CATEGORIES,
      index: 2,
    }),
    { name: 'Rolex Submariner', brand: 'Rolex', categoryId: 'cat-watches' }
  );
  const readyPriced = { ...readyUnpriced, queueId: 'q-3', sellingPrice: '4999' };
  const published = { ...readyPriced, queueId: 'q-4', publishStatus: 'published' };

  assert.equal(isQueueEntryPublishable(analyzing), false);
  assert.equal(isQueueEntryPublishable(readyUnpriced), false);
  assert.equal(isQueueEntryPublishable(readyPriced), true);
  assert.equal(isQueueEntryPublishable(published), false);

  const summary = summarizeBatchQueue([analyzing, readyUnpriced, readyPriced, published]);
  assert.equal(summary.total, 4);
  assert.equal(summary.inProgress, 1);
  assert.equal(summary.readyNeedsPrice, 1);
  assert.equal(summary.readyToPublish, 1);
  assert.equal(summary.published, 1);
});
