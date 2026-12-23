import { slugifyProductName } from './security.js';

export function makeBatchItemId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function makeSuggestedProductSku(name) {
  const base = slugifyProductName(name || 'item')
    .replace(/-/g, '')
    .slice(0, 6)
    .toUpperCase();
  const suffix = String(Math.floor(100 + Math.random() * 900));
  return `LS-${base || 'LUXE'}-${suffix}`;
}

export function createBatchQueueEntry({
  imageUrls = [],
  videoUrl = '',
  categories = [],
  stockQuantity = '5',
  lowStockThreshold = '2',
  postToDiscord = true,
  index = 1,
}) {
  return {
    queueId: makeBatchItemId(),
    itemNumber: index,
    aiStatus: 'queued', // 'queued' | 'analyzing' | 'ready' | 'failed'
    aiError: '',
    aiProvider: '',
    aiConfidence: '',
    publishStatus: 'draft', // 'draft' | 'publishing' | 'published' | 'error'
    publishError: '',
    publishedProductId: null,
    name: '',
    brand: 'Luxe Store',
    sku: makeSuggestedProductSku(`item${index}`),
    categoryId: categories[0]?.id || '',
    sellingPrice: '',
    originalPrice: '',
    stockQuantity: String(stockQuantity || '5'),
    lowStockThreshold: String(lowStockThreshold || '2'),
    shortDescription: '',
    fullDescription: '',
    specsText: '',
    imageUrls: Array.isArray(imageUrls) ? [...imageUrls] : [],
    videoUrl: String(videoUrl || '').trim(),
    status: 'active',
    postToDiscord: Boolean(postToDiscord),
    createdAt: Date.now(),
  };
}

export function applyAutofillToQueueEntry(entry, ai) {
  if (!entry) return entry;
  if (!ai || !ai.name) {
    return {
      ...entry,
      aiStatus: 'failed',
      aiError: 'AI could not identify this item clearly. Retry or enter details manually.',
    };
  }

  const nextName = entry.name.trim() ? entry.name : ai.name;
  const nextBrand =
    entry.brand.trim() && entry.brand.trim() !== 'Luxe Store'
      ? entry.brand
      : ai.brand || entry.brand || 'Luxe Store';
  const hasAutoSku = /^LS-(ITEM\d*|LUXE|TIME)-\d{3}$/.test(entry.sku || '');
  const nextSku = hasAutoSku ? makeSuggestedProductSku(nextName || nextBrand) : entry.sku;

  return {
    ...entry,
    aiStatus: 'ready',
    aiError: '',
    aiProvider: ai.provider || 'AI & Google Lens',
    aiConfidence: ai.confidence || 'medium',
    name: nextName,
    brand: nextBrand,
    sku: nextSku,
    categoryId: ai.categoryId || entry.categoryId,
    shortDescription: entry.shortDescription.trim()
      ? entry.shortDescription
      : ai.shortDescription || '',
    fullDescription: entry.fullDescription.trim()
      ? entry.fullDescription
      : ai.fullDescription || '',
    specsText: entry.specsText.trim() ? entry.specsText : ai.specsText || '',
  };
}

export function isQueueEntryPublishable(entry) {
  if (!entry || entry.publishStatus === 'published' || entry.publishStatus === 'publishing') {
    return false;
  }
  const hasImage = Array.isArray(entry.imageUrls) && entry.imageUrls.length > 0;
  const hasName = String(entry.name || '').trim().length >= 2;
  const price = Number(entry.sellingPrice);
  const hasValidPrice = Number.isFinite(price) && price > 0;
  return hasImage && hasName && hasValidPrice;
}

export function summarizeBatchQueue(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  let queued = 0;
  let analyzing = 0;
  let readyNeedsPrice = 0;
  let readyToPublish = 0;
  let failed = 0;
  let published = 0;

  for (const item of list) {
    if (item.publishStatus === 'published') {
      published += 1;
      continue;
    }
    if (item.aiStatus === 'queued') queued += 1;
    else if (item.aiStatus === 'analyzing') analyzing += 1;
    else if (item.aiStatus === 'failed') failed += 1;

    if (isQueueEntryPublishable(item)) {
      readyToPublish += 1;
    } else if (item.aiStatus === 'ready') {
      readyNeedsPrice += 1;
    }
  }

  return {
    total: list.length,
    queued,
    analyzing,
    inProgress: queued + analyzing,
    readyNeedsPrice,
    readyToPublish,
    failed,
    published,
  };
}
