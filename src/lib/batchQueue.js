import { ALLOWED_PROOF_MIME_TYPES, ALLOWED_VIDEO_MIME_TYPES, slugifyProductName } from './security.js';

const BATCH_QUEUE_STORAGE_KEY = 'luxe_admin_batch_queue_v1';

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

export function partitionMediaFiles(files = []) {
  const images = [];
  const videos = [];
  const rejected = [];

  for (const file of Array.from(files || [])) {
    if (!file) continue;
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    if (ALLOWED_PROOF_MIME_TYPES.includes(type) || /\.(jpe?g|png|webp)$/i.test(name)) {
      images.push(file);
    } else if (ALLOWED_VIDEO_MIME_TYPES.includes(type) || /\.(mp4|webm|mov)$/i.test(name)) {
      videos.push(file);
    } else {
      rejected.push(file.name || 'unsupported file');
    }
  }

  return { images, videos, rejected };
}

export function computeSuggestedMrp(sellingPrice, markupPercent = 30) {
  const price = Number(sellingPrice);
  if (!Number.isFinite(price) || price <= 0) return '';
  const pct = Math.max(1, Math.min(300, Number(markupPercent) || 30));
  const rawMrp = price * (1 + pct / 100);
  // Round nicely to nearest ₹50 above ₹500 or nearest ₹10 below
  const step = rawMrp >= 500 ? 50 : 10;
  return String(Math.ceil(rawMrp / step) * step);
}

export function createBatchQueueEntry({
  imageUrls = [],
  videoUrl = '',
  categories = [],
  forcedCategoryId = '',
  stockQuantity = '5',
  lowStockThreshold = '2',
  postToDiscord = true,
  index = 1,
  name = '',
  brand = 'Luxe Store',
  sellingPrice = '',
  originalPrice = '',
  colorHint = '',
}) {
  const lockCat = String(forcedCategoryId || '').trim();
  const cleanName = String(name || '').trim();
  const cleanColor = String(colorHint || '').trim();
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
    name: cleanName,
    nameAutoSeeded: Boolean(cleanName),
    skuAutoSeeded: Boolean(cleanName),
    colorHint: cleanColor,
    brand: String(brand || 'Luxe Store').trim() || 'Luxe Store',
    sku: makeSuggestedProductSku(cleanName || `item${index}`),
    categoryId: lockCat || categories[0]?.id || '',
    categoryLocked: Boolean(lockCat),
    sellingPrice: sellingPrice != null && sellingPrice !== '' ? String(sellingPrice) : '',
    originalPrice: originalPrice != null && originalPrice !== '' ? String(originalPrice) : '',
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

export function createColorSplitQueueEntries({
  splitResult,
  videoUrl = '',
  categories = [],
  forcedCategoryId = '',
  sellingPrice = '',
  originalPrice = '',
  stockQuantity = '5',
  lowStockThreshold = '2',
  postToDiscord = true,
  startIndex = 1,
}) {
  const groups = Array.isArray(splitResult?.groups) ? splitResult.groups : [];
  const sharedVideo = String(videoUrl || '').trim();
  const resolvedCategoryId = String(forcedCategoryId || splitResult?.categoryId || '').trim();

  return groups
    .filter((g) => Array.isArray(g?.imageUrls) && g.imageUrls.length > 0)
    .map((group, idx) =>
      createBatchQueueEntry({
        imageUrls: group.imageUrls,
        videoUrl: sharedVideo,
        categories,
        forcedCategoryId: resolvedCategoryId,
        stockQuantity,
        lowStockThreshold,
        postToDiscord,
        index: startIndex + idx,
        name: group.title || '',
        brand: splitResult?.brand || 'Luxe Store',
        sellingPrice,
        originalPrice,
        colorHint: group.colorName || '',
      })
    );
}

export function applySharedVideoToQueueEntries(entries = [], videoUrl = '') {
  const sharedVideo = String(videoUrl || '').trim();
  if (!sharedVideo) return entries;
  return (Array.isArray(entries) ? entries : []).map((entry) =>
    entry && entry.publishStatus !== 'published' ? { ...entry, videoUrl: sharedVideo } : entry
  );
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

  let nextName = !entry.name.trim() || entry.nameAutoSeeded ? ai.name : entry.name;
  const colorHint = String(entry.colorHint || '').trim();
  if (colorHint && !nextName.toLowerCase().includes(colorHint.toLowerCase())) {
    nextName = `${nextName} — ${colorHint}`;
  }

  const nextBrand =
    entry.brand.trim() && entry.brand.trim() !== 'Luxe Store'
      ? entry.brand
      : ai.brand || entry.brand || 'Luxe Store';
  const hasAutoSku =
    Boolean(entry.skuAutoSeeded) || /^LS-(ITEM\d*|LUXE|TIME)-\d{3}$/.test(entry.sku || '');
  const nextSku = hasAutoSku ? makeSuggestedProductSku(nextName || nextBrand) : entry.sku;

  let nextSpecs = entry.specsText.trim() ? entry.specsText : ai.specsText || '';
  if (colorHint && !/color(?:way|\/finish)?\s*:/i.test(nextSpecs)) {
    nextSpecs = nextSpecs ? `Colorway: ${colorHint}\n${nextSpecs}` : `Colorway: ${colorHint}`;
  }

  return {
    ...entry,
    aiStatus: 'ready',
    aiError: '',
    aiProvider: ai.provider || 'AI & Google Lens',
    aiConfidence: ai.confidence || 'medium',
    name: nextName,
    nameAutoSeeded: false,
    skuAutoSeeded: false,
    brand: nextBrand,
    sku: nextSku,
    categoryId: entry.categoryLocked ? entry.categoryId : ai.categoryId || entry.categoryId,
    shortDescription: entry.shortDescription.trim()
      ? entry.shortDescription
      : ai.shortDescription || '',
    fullDescription: entry.fullDescription.trim()
      ? entry.fullDescription
      : ai.fullDescription || '',
    specsText: nextSpecs,
  };
}

export function normalizeLoadedBatchQueue(rawEntries = []) {
  if (!Array.isArray(rawEntries)) return [];
  return rawEntries
    .filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        item.queueId &&
        Array.isArray(item.imageUrls) &&
        item.imageUrls.length > 0 &&
        item.publishStatus !== 'published'
    )
    .slice(0, 60)
    .map((item) => ({
      ...item,
      aiStatus: item.aiStatus === 'analyzing' ? 'queued' : item.aiStatus || 'queued',
      publishStatus: item.publishStatus === 'publishing' ? 'draft' : item.publishStatus || 'draft',
    }));
}

export function loadSavedBatchQueue() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BATCH_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    return normalizeLoadedBatchQueue(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveBatchQueue(entries = []) {
  if (typeof window === 'undefined') return;
  try {
    const drafts = normalizeLoadedBatchQueue(entries);
    if (drafts.length === 0) {
      window.localStorage.removeItem(BATCH_QUEUE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(BATCH_QUEUE_STORAGE_KEY, JSON.stringify(drafts));
    }
  } catch {
    // Ignore storage quota restrictions
  }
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
