import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Split,
  Star,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  buildGoogleLensSearchUrl,
  isSafeAssetImageUrl,
  isSafeAssetVideoUrl,
  MAX_PRODUCT_IMAGES,
} from '../../lib/security';
import {
  applyColorSeparationToQueueEntry,
  buildAutoGroupedQueuePlan,
  computeSuggestedMrp,
  createBatchQueueEntry,
  isQueueEntryPublishable,
  makeBatchItemId,
  partitionMediaFiles,
  promoteQueueEntryPhoto,
  removePhotoFromQueueEntry,
  splitPhotoOutOfQueueEntry,
  summarizeBatchQueue,
} from '../../lib/batchQueue';
import {
  createCatalogProductRecord,
  invokeLensGroupItems,
  invokeLensSeparateColors,
  uploadProductImagesToStorage,
  uploadProductVideoToStorage,
} from '../../lib/adminCatalogActions';
import './QuickBatchUploader.css';

const AUTO_GROUP_CHUNK_SIZE = 14;
const UPLOAD_WAVE_SIZE = 4;

export function QuickBatchUploader({
  categories = [],
  discordWebhooks = [],
  queue = [],
  setQueue,
  onRetryAi,
  onCatalogUpdated,
  onClose,
  setFeedback,
}) {
  const [uploadMode, setUploadMode] = useState('auto_group'); // 'auto_group' | 'split' | 'gallery'
  const [isDragging, setIsDragging] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [imageUrls, setImageUrls] = useState([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [defaultCategoryId, setDefaultCategoryId] = useState('');
  const [defaultStock, setDefaultStock] = useState('5');
  const [defaultDiscord, setDefaultDiscord] = useState(true);
  const [uploadingAny, setUploadingAny] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('');
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [batchPublishing, setBatchPublishing] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');

  const dropMediaInputRef = useRef(null);
  const priceInputRefs = useRef(new Map());
  const nextCounterRef = useRef(
    queue.reduce((max, item) => Math.max(max, item.itemNumber || 0), 0) + 1
  );

  useEffect(() => {
    const highest = queue.reduce((max, item) => Math.max(max, item.itemNumber || 0), 0);
    if (highest >= nextCounterRef.current) {
      nextCounterRef.current = highest + 1;
    }
  }, [queue]);

  const summary = useMemo(() => summarizeBatchQueue(queue), [queue]);
  const remainingSlots = Math.max(0, MAX_PRODUCT_IMAGES - imageUrls.length);

  const webhookByCatId = useMemo(() => {
    const map = new Map();
    for (const w of discordWebhooks || []) {
      if (w?.category_id) map.set(w.category_id, w);
    }
    return map;
  }, [discordWebhooks]);

  const processMixedMediaFiles = async (rawFiles) => {
    const { images, videos, rejected } = partitionMediaFiles(rawFiles);
    if (rejected.length > 0 && images.length === 0 && videos.length === 0) {
      setFeedback({
        type: 'error',
        text: `Use JPEG/PNG/WebP photos or MP4/WebM videos.`,
      });
      return;
    }

    if (uploadMode === 'auto_group' && images.length > 0 && imageUrls.length === 0) {
      setUploadingAny(true);
      const uploadedUrls = [];
      const uploadErrors = [];
      try {
        // 1. Upload photos in parallel waves of 4
        for (let i = 0; i < images.length; i += UPLOAD_WAVE_SIZE) {
          const wave = images.slice(i, i + UPLOAD_WAVE_SIZE);
          const doneCount = Math.min(i + wave.length, images.length);
          setUploadStatusText(`Uploading photos ${doneCount}/${images.length}...`);
          const { uploadedUrls: waveUrls, errors } = await uploadProductImagesToStorage(
            wave,
            `stock-drop-${Date.now()}-${i}`,
            wave.length
          );
          if (waveUrls.length > 0) uploadedUrls.push(...waveUrls);
          if (errors.length > 0) uploadErrors.push(...errors);
        }

        if (uploadedUrls.length === 0) {
          setFeedback({
            type: 'error',
            text: uploadErrors[0] || 'Could not upload any selected photos.',
          });
          return;
        }

        let optionalSingleVideo = '';
        if (videos.length === 1) {
          setUploadStatusText('Uploading attached video...');
          const vRes = await uploadProductVideoToStorage(videos[0], `stock-video-${Date.now()}`);
          if (vRes.videoUrl) optionalSingleVideo = vRes.videoUrl;
          else if (vRes.error) uploadErrors.push(vRes.error);
        }

        // 2. Group photos by item via Google Vision / Gemini Vision in 14-photo chunks
        const totalChunks = Math.ceil(uploadedUrls.length / AUTO_GROUP_CHUNK_SIZE);
        const anchorPool = [];
        let totalGroupedItems = 0;
        let groupFailures = 0;

        for (let c = 0; c < totalChunks; c += 1) {
          const chunkUrls = uploadedUrls.slice(
            c * AUTO_GROUP_CHUNK_SIZE,
            (c + 1) * AUTO_GROUP_CHUNK_SIZE
          );
          setUploadStatusText(
            `Google Vision separating items (batch ${c + 1}/${totalChunks}, ${totalGroupedItems} items found)...`
          );

          const groupRes = await invokeLensGroupItems(chunkUrls, categories, {
            anchors: anchorPool.slice(-4),
          });

          if (!groupRes.ok) {
            groupFailures += 1;
            const fallbackId = makeBatchItemId();
            const fallbackStart = nextCounterRef.current;
            nextCounterRef.current += 1;
            setQueue((prev) =>
              buildAutoGroupedQueuePlan({
                existingQueue: prev,
                groups: [
                  {
                    queueId: fallbackId,
                    matchedGroupId: '',
                    label: `Batch ${c + 1} (${chunkUrls.length} photos)`,
                    categoryId: defaultCategoryId,
                    imageUrls: chunkUrls,
                    videoUrl: totalChunks === 1 && optionalSingleVideo ? optionalSingleVideo : '',
                  },
                ],
                categories,
                forcedCategoryId: defaultCategoryId,
                stockQuantity: defaultStock,
                postToDiscord: defaultDiscord,
                startIndex: fallbackStart,
              }).nextQueue
            );
            totalGroupedItems += 1;
            continue;
          }

          const preparedGroups = groupRes.groups.map((g) => {
            const assignedQueueId = g.matchedGroupId ? '' : makeBatchItemId();
            if (assignedQueueId && g.imageUrls[0]) {
              anchorPool.push({
                groupId: assignedQueueId,
                label: g.label,
                imageUrl: g.imageUrls[0],
              });
            }
            return {
              ...g,
              queueId: assignedQueueId,
              videoUrl:
                totalChunks === 1 && groupRes.groups.length === 1 && optionalSingleVideo
                  ? optionalSingleVideo
                  : '',
            };
          });

          const newGroupCount = preparedGroups.filter((g) => g.queueId).length;
          const chunkStartIdx = nextCounterRef.current;
          nextCounterRef.current += newGroupCount;

          setQueue(
            (prev) =>
              buildAutoGroupedQueuePlan({
                existingQueue: prev,
                groups: preparedGroups,
                categories,
                forcedCategoryId: defaultCategoryId,
                stockQuantity: defaultStock,
                postToDiscord: defaultDiscord,
                startIndex: chunkStartIdx,
              }).nextQueue
          );
          totalGroupedItems += newGroupCount;
        }

        const warnNote =
          uploadErrors.length > 0 || groupFailures > 0
            ? ` (${uploadErrors.length} upload error(s), ${groupFailures} fallback batch(es))`
            : '';
        setFeedback({
          type: 'success',
          text: `Separated ${uploadedUrls.length} photo(s) into ${totalGroupedItems} item(s) via Google Vision — AI is now filling product details.${warnNote}`,
        });
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to auto-group stock photos.',
        });
      } finally {
        setUploadingAny(false);
        setUploadStatusText('');
      }
      return;
    }

    if (uploadMode === 'split' && images.length > 0 && imageUrls.length === 0) {
      setUploadingAny(true);
      const created = [];
      let firstErr = '';
      try {
        for (let i = 0; i < images.length; i++) {
          const itemNum = nextCounterRef.current;
          nextCounterRef.current += 1;
          setUploadStatusText(`Uploading ${i + 1}/${images.length}...`);

          const { uploadedUrls, errors } = await uploadProductImagesToStorage(
            [images[i]],
            `batch-${itemNum}`,
            1
          );
          if (uploadedUrls.length > 0) {
            let pairedVideo = '';
            if (images.length === 1 && videos.length > 0) {
              const vRes = await uploadProductVideoToStorage(videos[0], `batch-${itemNum}`);
              if (vRes.videoUrl) pairedVideo = vRes.videoUrl;
            }
            created.push(
              createBatchQueueEntry({
                imageUrls: uploadedUrls,
                videoUrl: pairedVideo,
                categories,
                forcedCategoryId: defaultCategoryId,
                stockQuantity: defaultStock,
                postToDiscord: defaultDiscord,
                index: itemNum,
              })
            );
          } else if (errors.length > 0 && !firstErr) {
            firstErr = errors[0];
          }
        }
        if (created.length > 0) {
          setQueue((prev) => [...prev, ...created]);
        } else if (firstErr) {
          setFeedback({ type: 'error', text: firstErr });
        }
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to upload files.',
        });
      } finally {
        setUploadingAny(false);
        setUploadStatusText('');
      }
      return;
    }

    setUploadingAny(true);
    try {
      if (images.length > 0 && remainingSlots > 0) {
        setUploadStatusText(`Uploading ${Math.min(images.length, remainingSlots)} photo(s)...`);
        const { uploadedUrls, errors } = await uploadProductImagesToStorage(
          images,
          `batch-${nextCounterRef.current}`,
          remainingSlots
        );
        if (uploadedUrls.length > 0) {
          setImageUrls((prev) => {
            const merged = [...prev];
            for (const u of uploadedUrls) {
              if (!merged.includes(u) && merged.length < MAX_PRODUCT_IMAGES) merged.push(u);
            }
            return merged;
          });
        }
        if (errors.length > 0) setFeedback({ type: 'error', text: errors[0] });
      }
      if (videos.length > 0) {
        setUploadStatusText('Uploading video...');
        const { videoUrl: uploaded, error } = await uploadProductVideoToStorage(
          videos[0],
          `batch-${nextCounterRef.current}`
        );
        if (error) setFeedback({ type: 'error', text: error });
        else if (uploaded) setVideoUrl(uploaded);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Upload failed.',
      });
    } finally {
      setUploadingAny(false);
      setUploadStatusText('');
    }
  };

  const handleDropFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (dropMediaInputRef.current) dropMediaInputRef.current.value = '';
    if (files.length > 0) await processMixedMediaFiles(files);
  };

  const handleZoneDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (uploadingAny) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) await processMixedMediaFiles(files);
  };

  const handleZonePaste = async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const files = items
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (files.length > 0 && !uploadingAny) {
      e.preventDefault();
      await processMixedMediaFiles(files);
    }
  };

  const handleQueueGalleryDraft = () => {
    if (uploadingAny || imageUrls.length === 0) return;
    const itemNum = nextCounterRef.current;
    nextCounterRef.current += 1;
    const entry = createBatchQueueEntry({
      imageUrls,
      videoUrl,
      categories,
      forcedCategoryId: defaultCategoryId,
      stockQuantity: defaultStock,
      postToDiscord: defaultDiscord,
      index: itemNum,
    });
    setQueue((prev) => [...prev, entry]);
    setImageUrls([]);
    setVideoUrl('');
  };

  const handleAddUrl = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    if (isSafeAssetImageUrl(clean)) {
      if (uploadMode === 'split' && imageUrls.length === 0) {
        const itemNum = nextCounterRef.current;
        nextCounterRef.current += 1;
        setQueue((prev) => [
          ...prev,
          createBatchQueueEntry({
            imageUrls: [clean],
            categories,
            forcedCategoryId: defaultCategoryId,
            stockQuantity: defaultStock,
            postToDiscord: defaultDiscord,
            index: itemNum,
          }),
        ]);
        setUrlInput('');
        return;
      }
      if (!imageUrls.includes(clean) && imageUrls.length < MAX_PRODUCT_IMAGES) {
        setImageUrls((prev) => [...prev, clean]);
      }
      setUrlInput('');
      return;
    }
    if (isSafeAssetVideoUrl(clean)) {
      setVideoUrl(clean);
      setUrlInput('');
      return;
    }
    setFeedback({ type: 'error', text: 'URL must start with https:// or /.' });
  };

  const handleAttachVideoToQueueItem = async (queueId, file) => {
    if (!file) return;
    setUploadingAny(true);
    setUploadStatusText('Uploading video...');
    try {
      const { videoUrl: uploaded, error } = await uploadProductVideoToStorage(
        file,
        `batch-vid-${Date.now()}`
      );
      if (error) {
        setFeedback({ type: 'error', text: error });
      } else if (uploaded) {
        updateQueueItem(queueId, { videoUrl: uploaded });
        setFeedback({ type: 'success', text: 'Video attached to item.' });
      }
    } finally {
      setUploadingAny(false);
      setUploadStatusText('');
    }
  };

  const updateQueueItem = (queueId, patch) => {
    setQueue((prev) =>
      prev.map((item) => (item.queueId === queueId ? { ...item, ...patch } : item))
    );
  };

  const removeQueueItem = (queueId) => {
    setQueue((prev) => prev.filter((item) => item.queueId !== queueId));
  };

  const toggleExpand = (queueId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(queueId)) next.delete(queueId);
      else next.add(queueId);
      return next;
    });
  };

  const applyBulkMrpMarkup = (pct) => {
    let updated = 0;
    setQueue((prev) =>
      prev.map((item) => {
        if (item.publishStatus === 'published') return item;
        const mrp = computeSuggestedMrp(item.sellingPrice, pct);
        if (!mrp) return item;
        updated += 1;
        return { ...item, originalPrice: mrp };
      })
    );
    if (updated > 0) {
      setFeedback({ type: 'success', text: `Set +${pct}% MRP on ${updated} item(s).` });
    }
  };

  const publishSingleItem = async (item) => {
    if (!item) return { ok: false, error: 'Missing item.' };
    updateQueueItem(item.queueId, { publishStatus: 'publishing', publishError: '' });

    const res = await createCatalogProductRecord({
      name: item.name,
      brand: item.brand,
      sku: item.sku,
      categoryId: item.categoryId,
      sellingPrice: item.sellingPrice,
      originalPrice: item.originalPrice,
      stockQuantity: item.stockQuantity,
      lowStockThreshold: item.lowStockThreshold,
      shortDescription: item.shortDescription,
      fullDescription: item.fullDescription,
      imageUrls: item.imageUrls,
      colorOptions: item.colorOptions || [],
      videoUrl: item.videoUrl,
      status: item.status || 'active',
      specsText: item.specsText,
      postToDiscord: item.postToDiscord,
    });

    if (!res.ok) {
      updateQueueItem(item.queueId, {
        publishStatus: 'error',
        publishError: res.error || 'Could not publish.',
      });
      return res;
    }

    updateQueueItem(item.queueId, {
      publishStatus: 'published',
      publishError: '',
      publishedProductId: res.productId,
    });
    return res;
  };

  const handlePublishOne = async (item) => {
    const res = await publishSingleItem(item);
    if (res.ok) {
      setFeedback({ type: 'success', text: `Published ${res.name}.${res.discordNote || ''}` });
      onCatalogUpdated();
    } else {
      setFeedback({ type: 'error', text: res.error });
    }
  };

  const handlePublishAll = async () => {
    if (batchPublishing) return;
    const candidates = queue.filter(isQueueEntryPublishable);
    if (candidates.length === 0) return;

    setBatchPublishing(true);
    let publishedCount = 0;
    let firstErr = '';

    for (let i = 0; i < candidates.length; i++) {
      setBatchProgress(`${i + 1}/${candidates.length}...`);
      const res = await publishSingleItem(candidates[i]);
      if (res.ok) publishedCount += 1;
      else if (!firstErr) firstErr = res.error;
    }

    setBatchPublishing(false);
    setBatchProgress('');
    if (publishedCount > 0) onCatalogUpdated();

    setFeedback({
      type: firstErr && publishedCount === 0 ? 'error' : 'success',
      text: firstErr
        ? `Published ${publishedCount}/${candidates.length}. Issue: ${firstErr}`
        : `Published ${publishedCount} item${publishedCount === 1 ? '' : 's'}.`,
    });
  };

  const handlePriceKeyDown = (e, queueId) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const draftIds = queue
      .filter((it) => it.publishStatus !== 'published')
      .map((it) => it.queueId);
    const idx = draftIds.indexOf(queueId);
    if (idx !== -1 && idx + 1 < draftIds.length) {
      const nextInput = priceInputRefs.current.get(draftIds[idx + 1]);
      nextInput?.focus();
      nextInput?.select?.();
    }
  };

  return (
    <div
      className="adm-panel adm-min-batch"
      role="region"
      aria-label="Quick batch product uploader"
      onPaste={handleZonePaste}
    >
      {/* Minimal Header */}
      <div className="adm-min-head">
        <div className="adm-min-title-group">
          <h2>Quick Batch</h2>
          {queue.length > 0 && (
            <span className="adm-min-count">
              {summary.total - summary.published} queued · {summary.readyToPublish} ready
              {summary.inProgress > 0 ? ` · ${summary.inProgress} scanning` : ''}
            </span>
          )}
        </div>

        <div className="adm-min-head-actions">
          <button
            type="button"
            className={`adm-min-mode-btn ${uploadMode === 'auto_group' ? 'is-active' : ''}`}
            disabled={uploadingAny}
            onClick={() => setUploadMode('auto_group')}
          >
            <Sparkles size={12} strokeWidth={1.6} /> Auto-group (2–10/item)
          </button>
          <button
            type="button"
            className={`adm-min-mode-btn ${uploadMode === 'split' ? 'is-active' : ''}`}
            disabled={uploadingAny}
            onClick={() => setUploadMode('split')}
          >
            1 photo = 1 item
          </button>
          <button
            type="button"
            className={`adm-min-mode-btn ${uploadMode === 'gallery' ? 'is-active' : ''}`}
            disabled={uploadingAny}
            onClick={() => setUploadMode('gallery')}
          >
            Gallery
          </button>
          <button
            type="button"
            className={`adm-min-mode-btn ${optionsOpen ? 'is-active' : ''}`}
            onClick={() => setOptionsOpen((p) => !p)}
            aria-expanded={optionsOpen}
          >
            <SlidersHorizontal size={12} strokeWidth={1.6} /> Options
          </button>
          <button type="button" className="adm-min-icon-btn" aria-label="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* Collapsible Defaults & URL Paste */}
      {optionsOpen && (
        <div className="adm-min-options">
          <div className="adm-min-options-grid">
            <label className="adm-field">
              <span>Default category</span>
              <select
                value={defaultCategoryId}
                onChange={(e) => setDefaultCategoryId(e.target.value)}
              >
                <option value="">Auto-detect via AI</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="adm-field">
              <span>Default stock</span>
              <input
                type="number"
                min={0}
                max={100000}
                value={defaultStock}
                onChange={(e) => setDefaultStock(e.target.value)}
              />
            </label>
            <label className="adm-discord-toggle">
              <input
                type="checkbox"
                checked={defaultDiscord}
                onChange={(e) => setDefaultDiscord(e.target.checked)}
              />
              <span>Post to Discord</span>
            </label>
          </div>
          <div className="adm-url-add-group">
            <input
              type="url"
              maxLength={500}
              placeholder="Paste https:// image or video URL..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddUrl();
                }
              }}
            />
            <button
              type="button"
              className="adm-secondary-btn"
              disabled={!urlInput.trim()}
              onClick={handleAddUrl}
            >
              <Plus size={14} strokeWidth={1.6} />
              <span>Add</span>
            </button>
          </div>
        </div>
      )}

      {/* Minimal Drop Zone */}
      <input
        ref={dropMediaInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
        className="adm-hidden-file"
        onChange={handleDropFiles}
      />
      <div
        className={`adm-min-drop ${isDragging ? 'is-dragging' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => {
          if (!uploadingAny) dropMediaInputRef.current?.click();
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !uploadingAny) {
            e.preventDefault();
            dropMediaInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleZoneDrop}
      >
        <div className="adm-min-drop-copy">
          {uploadingAny ? (
            <Loader2 size={18} className="adm-spin" />
          ) : (
            <Upload size={18} strokeWidth={1.5} />
          )}
          <div>
            <strong>
              {uploadingAny
                ? uploadStatusText || 'Uploading...'
                : uploadMode === 'auto_group'
                ? 'Drop ALL stock photos at once — Google Vision groups each item (2–10 photos) & fills details'
                : uploadMode === 'split'
                ? 'Drop or select photos — each queues automatically'
                : 'Drop photos & video for one item'}
            </strong>
            <small>
              {uploadMode === 'auto_group'
                ? 'Upload 10, 50, or 100+ mixed photos together; AI separates items automatically, then just enter prices'
                : 'Supports drag-and-drop and Ctrl+V paste'}
            </small>
          </div>
        </div>
        <span className="adm-secondary-btn adm-btn-sm">
          {uploadingAny ? 'Wait...' : 'Browse files'}
        </span>
      </div>

      {/* Pending Gallery Preview (Gallery Mode only) */}
      {(imageUrls.length > 0 || videoUrl) && (
        <div className="adm-min-gallery-draft">
          <div className="adm-min-thumbs">
            {imageUrls.map((url, idx) => (
              <div key={`${url}-${idx}`} className="adm-min-thumb-chip">
                <img src={url} alt="" />
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <X size={10} />
                </button>
              </div>
            ))}
            {videoUrl && (
              <span className="adm-pill">
                <Video size={12} /> Video attached
              </span>
            )}
          </div>
          <button
            type="button"
            className="adm-primary-btn adm-btn-sm"
            disabled={imageUrls.length === 0 || uploadingAny}
            onClick={handleQueueGalleryDraft}
          >
            <span>Queue item →</span>
          </button>
        </div>
      )}

      {/* Minimal Unified Queue List */}
      {queue.length > 0 && (
        <div className="adm-min-list">
          {queue.map((item) => {
            const isPublished = item.publishStatus === 'published';
            const isPublishing = item.publishStatus === 'publishing';
            const isExpanded = expandedIds.has(item.queueId);
            const canPublish = isQueueEntryPublishable(item);
            const selectedCat = categories.find((c) => c.id === item.categoryId);
            const catHook = webhookByCatId.get(item.categoryId);
            const lensUrl = buildGoogleLensSearchUrl(item.imageUrls[0]);

            return (
              <article
                key={item.queueId}
                className={`adm-min-item ${isPublished ? 'is-published' : ''}`}
              >
                <div className="adm-min-row">
                  <div className="adm-min-avatar">
                    <img src={item.imageUrls[0]} alt={item.name || ''} />
                    {item.imageUrls.length > 1 && (
                      <span className="adm-min-media-count">{item.imageUrls.length}</span>
                    )}
                  </div>

                  <div className="adm-min-info">
                    <input
                      type="text"
                      className="adm-min-name-input"
                      disabled={isPublished || isPublishing}
                      maxLength={120}
                      placeholder={
                        item.aiStatus === 'analyzing' || item.aiStatus === 'queued'
                          ? item.groupHint
                            ? `${item.groupHint} · AI filling details...`
                            : 'Identifying item...'
                          : 'Product title'
                      }
                      value={item.name}
                      onChange={(e) => updateQueueItem(item.queueId, { name: e.target.value })}
                    />

                    <div className="adm-min-subline">
                      <select
                        className="adm-min-cat-inline"
                        disabled={isPublished || isPublishing}
                        value={item.categoryId}
                        onChange={(e) =>
                          updateQueueItem(item.queueId, {
                            categoryId: e.target.value,
                            categoryLocked: true,
                          })
                        }
                      >
                        <option value="">Uncategorized</option>
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>

                      {item.imageUrls.length > 1 && (
                        <span>· {item.imageUrls.length} photos</span>
                      )}
                      {Array.isArray(item.colorOptions) && item.colorOptions.length > 1 && (
                        <span className="adm-min-color-summary">
                          ·{' '}
                          {item.colorOptions.slice(0, 5).map((c, idx) => (
                            <span
                              key={`${c.name}-${idx}`}
                              className="adm-swatch-dot"
                              style={{ backgroundColor: c.hex || '#7C1424' }}
                              title={c.name}
                            />
                          ))}
                          <span>{item.colorOptions.length} colours</span>
                        </span>
                      )}
                      {item.videoUrl && <span>· Video</span>}
                      {item.aiStatus === 'analyzing' && (
                        <span>
                          · <Loader2 size={11} className="adm-spin" /> AI filling
                        </span>
                      )}
                      {item.aiStatus === 'ready' && !item.sellingPrice && (
                        <span className="adm-min-status-ready">· Enter ₹ Price</span>
                      )}
                      {item.aiStatus === 'failed' && (
                        <>
                          <span className="adm-min-status-err">· AI failed</span>
                          <button
                            type="button"
                            className="adm-min-link-btn"
                            onClick={() => onRetryAi(item.queueId)}
                          >
                            Retry
                          </button>
                        </>
                      )}
                      {item.publishError && (
                        <span className="adm-min-status-err">· {item.publishError}</span>
                      )}
                    </div>
                  </div>

                  <input
                    ref={(el) => {
                      if (el) priceInputRefs.current.set(item.queueId, el);
                      else priceInputRefs.current.delete(item.queueId);
                    }}
                    type="number"
                    min={1}
                    step="any"
                    disabled={isPublished || isPublishing}
                    className={`adm-min-price-input ${
                      !isPublished && !item.sellingPrice ? 'is-missing' : ''
                    }`}
                    placeholder="₹ Price"
                    aria-label={`Selling price for item #${item.itemNumber}`}
                    value={item.sellingPrice}
                    onKeyDown={(e) => handlePriceKeyDown(e, item.queueId)}
                    onChange={(e) =>
                      updateQueueItem(item.queueId, {
                        sellingPrice: e.target.value,
                        publishError: '',
                      })
                    }
                  />

                  <div className="adm-min-row-actions">
                    {isPublished ? (
                      <span className="adm-pill adm-pill-delivered">
                        <Check size={12} /> Live
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="adm-primary-btn adm-min-pub-btn"
                          disabled={!canPublish || batchPublishing}
                          onClick={() => handlePublishOne(item)}
                        >
                          {isPublishing ? '...' : 'Publish'}
                        </button>
                        <button
                          type="button"
                          className="adm-min-icon-btn"
                          aria-label="Edit details"
                          onClick={() => toggleExpand(item.queueId)}
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          className="adm-min-icon-btn"
                          aria-label="Retry AI"
                          disabled={
                            isPublishing ||
                            item.aiStatus === 'analyzing' ||
                            item.aiStatus === 'queued'
                          }
                          onClick={() => onRetryAi(item.queueId)}
                        >
                          <RefreshCw
                            size={13}
                            className={item.aiStatus === 'analyzing' ? 'adm-spin' : ''}
                          />
                        </button>
                        <button
                          type="button"
                          className="adm-min-icon-btn"
                          disabled={isPublishing}
                          aria-label={`Remove item #${item.itemNumber}`}
                          onClick={() => removeQueueItem(item.queueId)}
                        >
                          <X size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="adm-min-drawer">
                    <div className="adm-min-drawer-photos">
                      <span className="adm-min-drawer-photos-label">
                        Grouped photos ({item.imageUrls.length}):
                      </span>
                      <div className="adm-min-drawer-photo-strip">
                        {item.imageUrls.map((url, photoIdx) => (
                          <div key={`${url}-${photoIdx}`} className="adm-min-drawer-thumb">
                            <img src={url} alt={`Photo ${photoIdx + 1}`} />
                            <div className="adm-min-drawer-thumb-actions">
                              {photoIdx > 0 && !isPublished && (
                                <button
                                  type="button"
                                  title="Make primary cover photo"
                                  aria-label="Make primary photo"
                                  onClick={() =>
                                    setQueue((prev) =>
                                      promoteQueueEntryPhoto(prev, item.queueId, url)
                                    )
                                  }
                                >
                                  <Star size={10} />
                                </button>
                              )}
                              {item.imageUrls.length > 1 && !isPublished && (
                                <button
                                  type="button"
                                  title="Split this photo into its own item"
                                  aria-label="Split photo to separate item"
                                  onClick={() => {
                                    const splitIdx = nextCounterRef.current;
                                    nextCounterRef.current += 1;
                                    setQueue((prev) =>
                                      splitPhotoOutOfQueueEntry(
                                        prev,
                                        item.queueId,
                                        url,
                                        categories,
                                        splitIdx
                                      )
                                    );
                                  }}
                                >
                                  <Split size={10} />
                                </button>
                              )}
                              {item.imageUrls.length > 1 && !isPublished && (
                                <button
                                  type="button"
                                  title="Remove photo from item"
                                  aria-label="Remove photo"
                                  onClick={() =>
                                    setQueue((prev) =>
                                      removePhotoFromQueueEntry(prev, item.queueId, url)
                                    )
                                  }
                                >
                                  <X size={10} />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {item.imageUrls.length > 1 && (
                      <div className="adm-min-drawer-colors">
                        <div className="adm-min-drawer-colors-head">
                          <span>
                            Detected colours ({(item.colorOptions || []).length})
                          </span>
                          {!isPublished && (
                            <button
                              type="button"
                              className="adm-min-link-btn"
                              onClick={async () => {
                                setUploadStatusText(`Separating colours for #${item.itemNumber}...`);
                                try {
                                  const colorRes = await invokeLensSeparateColors(item.imageUrls);
                                  if (colorRes.ok && colorRes.colors.length >= 2) {
                                    updateQueueItem(
                                      item.queueId,
                                      applyColorSeparationToQueueEntry(item, colorRes)
                                    );
                                    setFeedback({
                                      type: 'success',
                                      text: `Separated ${colorRes.colors.length} colours for #${item.itemNumber}.`,
                                    });
                                  } else {
                                    setFeedback({
                                      type: colorRes.ok ? 'info' : 'error',
                                      text:
                                        colorRes.error ||
                                        'AI found only 1 colourway across these photos.',
                                    });
                                  }
                                } finally {
                                  setUploadStatusText('');
                                }
                              }}
                            >
                              Separate colours with AI
                            </button>
                          )}
                        </div>
                        {Array.isArray(item.colorOptions) && item.colorOptions.length > 0 && (
                          <div className="adm-min-color-chips">
                            {item.colorOptions.map((c, idx) => (
                              <span key={`${c.name}-${idx}`} className="adm-min-color-chip">
                                <span
                                  className="adm-swatch-dot"
                                  style={{ backgroundColor: c.hex || '#7C1424' }}
                                />
                                <span>{c.name}</span>
                                {!isPublished && (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${c.name}`}
                                    onClick={() =>
                                      updateQueueItem(item.queueId, {
                                        colorOptions: item.colorOptions.filter(
                                          (_, i) => i !== idx
                                        ),
                                      })
                                    }
                                  >
                                    <X size={10} />
                                  </button>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="adm-product-form-grid">
                      <label className="adm-field">
                        <span>MRP (₹, opt.)</span>
                        <input
                          type="number"
                          min={1}
                          step="any"
                          disabled={isPublished}
                          value={item.originalPrice}
                          onChange={(e) =>
                            updateQueueItem(item.queueId, { originalPrice: e.target.value })
                          }
                        />
                      </label>
                      <label className="adm-field">
                        <span>Stock</span>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          disabled={isPublished}
                          value={item.stockQuantity}
                          onChange={(e) =>
                            updateQueueItem(item.queueId, { stockQuantity: e.target.value })
                          }
                        />
                      </label>
                      <label className="adm-field">
                        <span>Brand</span>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={isPublished}
                          value={item.brand}
                          onChange={(e) => updateQueueItem(item.queueId, { brand: e.target.value })}
                        />
                      </label>
                      <label className="adm-field">
                        <span>SKU</span>
                        <input
                          type="text"
                          maxLength={40}
                          disabled={isPublished}
                          value={item.sku}
                          onChange={(e) =>
                            updateQueueItem(item.queueId, { sku: e.target.value.toUpperCase() })
                          }
                        />
                      </label>
                      <label className="adm-field adm-full-span">
                        <span>Description</span>
                        <textarea
                          rows={3}
                          maxLength={4000}
                          disabled={isPublished}
                          value={item.fullDescription}
                          onChange={(e) =>
                            updateQueueItem(item.queueId, { fullDescription: e.target.value })
                          }
                        />
                      </label>
                      <label className="adm-field adm-full-span">
                        <span>Specifications (one per line)</span>
                        <textarea
                          rows={3}
                          disabled={isPublished}
                          value={item.specsText}
                          onChange={(e) =>
                            updateQueueItem(item.queueId, { specsText: e.target.value })
                          }
                        />
                      </label>
                    </div>
                    <div className="adm-batch-expanded-foot">
                      <label className="adm-discord-toggle">
                        <input
                          type="checkbox"
                          disabled={isPublished}
                          checked={Boolean(item.postToDiscord)}
                          onChange={(e) =>
                            updateQueueItem(item.queueId, { postToDiscord: e.target.checked })
                          }
                        />
                        <span>
                          Discord ({catHook?.is_enabled ? selectedCat?.name || 'On' : 'No webhook'})
                        </span>
                      </label>
                      {!isPublished && (
                        <label className="adm-secondary-btn adm-btn-sm" style={{ cursor: 'pointer' }}>
                          <Video size={12} />
                          <span>{item.videoUrl ? 'Replace video' : 'Add video'}</span>
                          <input
                            type="file"
                            accept="video/mp4,video/webm,video/quicktime"
                            className="adm-hidden-file"
                            disabled={uploadingAny}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (file) handleAttachVideoToQueueItem(item.queueId, file);
                            }}
                          />
                        </label>
                      )}
                      {lensUrl && (
                        <a
                          href={lensUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="adm-secondary-btn adm-btn-sm"
                        >
                          <ExternalLink size={12} /> Google Lens
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Minimal Action Footer */}
      {queue.length > 0 && (
        <div className="adm-min-foot">
          <div className="adm-min-foot-utils">
            <button
              type="button"
              className="adm-secondary-btn adm-btn-sm"
              disabled={batchPublishing || summary.readyToPublish === 0}
              onClick={() => applyBulkMrpMarkup(30)}
            >
              +30% MRP
            </button>
            {summary.published > 0 && (
              <button
                type="button"
                className="adm-secondary-btn adm-btn-sm"
                disabled={batchPublishing}
                onClick={() =>
                  setQueue((prev) => prev.filter((it) => it.publishStatus !== 'published'))
                }
              >
                Clear live ({summary.published})
              </button>
            )}
          </div>

          <button
            type="button"
            className="adm-primary-btn"
            disabled={batchPublishing || summary.readyToPublish === 0}
            onClick={handlePublishAll}
          >
            <Check size={15} strokeWidth={1.6} />
            <span>
              {batchPublishing
                ? `Publishing ${batchProgress}`
                : `Publish all (${summary.readyToPublish})`}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
