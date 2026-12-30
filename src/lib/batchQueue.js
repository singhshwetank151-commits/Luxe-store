import {
  ALLOWED_PROOF_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_PRODUCT_IMAGES,
  slugifyProductName,
} from './security.js';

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
  queueId = '',
  imageUrls = [],
  videoUrl = '',
  categories = [],
  forcedCategoryId = '',
  stockQuantity = '5',
  lowStockThreshold = '2',
  postToDiscord = true,
  index = 1,
}) {
  const lockCat = String(forcedCategoryId || '').trim();
  return {
    queueId: queueId || makeBatchItemId(),
    itemNumber: index,
    aiStatus: 'queued', // 'queued' | 'analyzing' | 'ready' | 'failed'
    aiError: '',
    aiProvider: '',
    aiConfidence: '',
    publishStatus: 'draft', // 'draft' | 'publishing' | 'published' | 'error'
    publishError: '',
    publishedProductId: null,
    groupHint: '',
    name: '',
    brand: 'Luxe Store',
    sku: makeSuggestedProductSku(`item${index}`),
    categoryId: lockCat || categories[0]?.id || '',
    categoryLocked: Boolean(lockCat),
    sellingPrice: '',
    originalPrice: '',
    stockQuantity: String(stockQuantity || '5'),
    lowStockThreshold: String(lowStockThreshold || '2'),
    shortDescription: '',
    fullDescription: '',
    specsText: '',
    imageUrls: Array.isArray(imageUrls) ? [...imageUrls] : [],
    colorOptions: [],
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
    categoryId: entry.categoryLocked ? entry.categoryId : ai.categoryId || entry.categoryId,
    shortDescription: entry.shortDescription.trim()
      ? entry.shortDescription
      : ai.shortDescription || '',
    fullDescription: entry.fullDescription.trim()
      ? entry.fullDescription
      : ai.fullDescription || '',
    specsText: entry.specsText.trim() ? entry.specsText : ai.specsText || '',
  };
}

export function applyColorSeparationToQueueEntry(entry, colorResult) {
  if (!entry) return entry;
  const detected = Array.isArray(colorResult?.colors) ? colorResult.colors : [];
  if (colorResult?.hasMultipleColors && detected.length >= 2) {
    return {
      ...entry,
      colorOptions: detected,
    };
  }
  return entry;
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
    .slice(0, 250)
    .map((item) => ({
      ...item,
      colorOptions: Array.isArray(item.colorOptions) ? item.colorOptions : [],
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

export function buildAutoGroupedQueuePlan({
  existingQueue = [],
  groups = [],
  categories = [],
  forcedCategoryId = '',
  stockQuantity = '5',
  lowStockThreshold = '2',
  postToDiscord = true,
  startIndex = 1,
}) {
  const nextQueue = Array.isArray(existingQueue) ? existingQueue.map((e) => ({ ...e })) : [];
  const byQueueId = new Map(nextQueue.map((entry) => [entry.queueId, entry]));
  const createdIds = [];
  const mergedIds = [];
  let currentIdx = Math.max(1, Number(startIndex) || 1);

  for (const group of Array.isArray(groups) ? groups : []) {
    const cleanUrls = (Array.isArray(group?.imageUrls) ? group.imageUrls : [])
      .map((u) => String(u || '').trim())
      .filter(Boolean);
    if (cleanUrls.length === 0) continue;

    let remaining = [...cleanUrls];
    const targetId = String(group?.matchedGroupId || '').trim();
    const targetEntry = targetId ? byQueueId.get(targetId) : null;

    if (targetEntry && targetEntry.publishStatus !== 'published') {
      const merged = [...(Array.isArray(targetEntry.imageUrls) ? targetEntry.imageUrls : [])];
      const overflow = [];
      for (const u of remaining) {
        if (merged.includes(u)) continue;
        if (merged.length < MAX_PRODUCT_IMAGES) {
          merged.push(u);
        } else {
          overflow.push(u);
        }
      }
      targetEntry.imageUrls = merged;
      if (!mergedIds.includes(targetEntry.queueId)) {
        mergedIds.push(targetEntry.queueId);
      }
      remaining = overflow;
    }

    while (remaining.length > 0) {
      const slice = remaining.slice(0, MAX_PRODUCT_IMAGES);
      remaining = remaining.slice(MAX_PRODUCT_IMAGES);
      const itemIdx = currentIdx;
      currentIdx += 1;
      const entry = createBatchQueueEntry({
        queueId: String(group?.queueId || '').trim(),
        imageUrls: slice,
        videoUrl: String(group?.videoUrl || '').trim(),
        categories,
        forcedCategoryId: forcedCategoryId || group?.categoryId || '',
        stockQuantity,
        lowStockThreshold,
        postToDiscord,
        index: itemIdx,
      });
      if (!forcedCategoryId && group?.categoryId) {
        entry.categoryLocked = false;
      }
      entry.groupHint = String(group?.label || '').trim();
      nextQueue.push(entry);
      byQueueId.set(entry.queueId, entry);
      createdIds.push(entry.queueId);
    }
  }

  return {
    nextQueue,
    createdIds,
    mergedIds,
    nextIndex: currentIdx,
  };
}

export function promoteQueueEntryPhoto(entries = [], queueId, photoUrl) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    if (!entry || entry.queueId !== queueId || !Array.isArray(entry.imageUrls)) return entry;
    if (!entry.imageUrls.includes(photoUrl)) return entry;
    return {
      ...entry,
      imageUrls: [photoUrl, ...entry.imageUrls.filter((u) => u !== photoUrl)],
    };
  });
}

export function removePhotoFromQueueEntry(entries = [], queueId, photoUrl) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    if (!entry || entry.queueId !== queueId || !Array.isArray(entry.imageUrls)) return entry;
    if (entry.imageUrls.length <= 1 || !entry.imageUrls.includes(photoUrl)) return entry;
    return {
      ...entry,
      imageUrls: entry.imageUrls.filter((u) => u !== photoUrl),
    };
  });
}

export function splitPhotoOutOfQueueEntry(
  entries = [],
  queueId,
  photoUrl,
  categories = [],
  nextIndex = 1
) {
  const list = Array.isArray(entries) ? entries : [];
  const sourceIdx = list.findIndex((entry) => entry?.queueId === queueId);
  if (sourceIdx === -1) return list;
  const source = list[sourceIdx];
  if (!Array.isArray(source.imageUrls) || source.imageUrls.length < 2) return list;
  if (!source.imageUrls.includes(photoUrl)) return list;

  const updatedSource = {
    ...source,
    imageUrls: source.imageUrls.filter((u) => u !== photoUrl),
  };
  const newEntry = createBatchQueueEntry({
    imageUrls: [photoUrl],
    videoUrl: source.videoUrl || '',
    categories,
    forcedCategoryId: source.categoryLocked ? source.categoryId : '',
    stockQuantity: source.stockQuantity,
    lowStockThreshold: source.lowStockThreshold,
    postToDiscord: source.postToDiscord,
    index: nextIndex,
  });

  const next = [...list];
  next[sourceIdx] = updatedSource;
  next.splice(sourceIdx + 1, 0, newEntry);
  return next;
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
