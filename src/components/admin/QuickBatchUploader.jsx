import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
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
  applySharedVideoToQueueEntries,
  computeSuggestedMrp,
  createBatchQueueEntry,
  createColorSplitQueueEntries,
  isQueueEntryPublishable,
  partitionMediaFiles,
  summarizeBatchQueue,
} from '../../lib/batchQueue';
import {
  createCatalogProductRecord,
  invokeLensSplitColors,
  uploadProductImagesToStorage,
  uploadProductVideoToStorage,
} from '../../lib/adminCatalogActions';
import './QuickBatchUploader.css';

export function QuickBatchUploader({
  categories = [],
  discordWebhooks = [],
  queue = [],
  setQueue,
  onRetryAi,
  onSplitColors,
  onCatalogUpdated,
  onClose,
  setFeedback,
}) {
  const [uploadMode, setUploadMode] = useState('split'); // 'split' | 'colors' | 'gallery'
  const [splittingColors, setSplittingColors] = useState(false);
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

    if (uploadMode === 'colors' && images.length > 0 && imageUrls.length === 0) {
      setUploadingAny(true);
      try {
        let sharedVideo = videoUrl || '';
        if (!sharedVideo && videos.length > 0) {
          setUploadStatusText('Uploading shared video...');
          const vRes = await uploadProductVideoToStorage(videos[0], `batch-video-${nextCounterRef.current}`);
          if (vRes.error) setFeedback({ type: 'error', text: vRes.error });
          else if (vRes.videoUrl) sharedVideo = vRes.videoUrl;
        }

        setUploadStatusText(`Uploading ${images.length} photo(s) for AI color split...`);
        const { uploadedUrls, errors } = await uploadProductImagesToStorage(
          images,
          `batch-colors-${nextCounterRef.current}`,
          Math.min(12, MAX_PRODUCT_IMAGES)
        );
        if (errors.length > 0 && uploadedUrls.length === 0) {
          setFeedback({ type: 'error', text: errors[0] });
          return;
        }

        if (uploadedUrls.length === 1) {
          const itemNum = nextCounterRef.current;
          nextCounterRef.current += 1;
          setQueue((prev) => [
            ...prev,
            createBatchQueueEntry({
              imageUrls: uploadedUrls,
              videoUrl: sharedVideo,
              categories,
              forcedCategoryId: defaultCategoryId,
              stockQuantity: defaultStock,
              postToDiscord: defaultDiscord,
              index: itemNum,
            }),
          ]);
          return;
        }

        if (uploadedUrls.length >= 2) {
          setUploadStatusText('Separating colors via Google Lens AI Vision...');
          if (onSplitColors) {
            await onSplitColors({
              imageUrls: uploadedUrls,
              videoUrl: sharedVideo,
              categoryId: defaultCategoryId,
              stockQuantity: defaultStock,
              postToDiscord: defaultDiscord,
            });
          } else {
            const splitRes = await invokeLensSplitColors(uploadedUrls, categories);
            if (!splitRes.ok) {
              setFeedback({ type: 'error', text: splitRes.error || 'Could not separate colors.' });
              return;
            }
            const startIndex = nextCounterRef.current;
            const createdEntries = createColorSplitQueueEntries({
              splitResult: splitRes,
              videoUrl: sharedVideo,
              categories,
              forcedCategoryId: defaultCategoryId || splitRes.categoryId,
              stockQuantity: defaultStock,
              postToDiscord: defaultDiscord,
              startIndex,
            });
            nextCounterRef.current += createdEntries.length;
            setQueue((prev) => [...prev, ...createdEntries]);
          }
        }
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to separate color photos.',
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
        let sharedVideo = videoUrl || '';
        if (!sharedVideo && videos.length > 0) {
          setUploadStatusText('Uploading shared video...');
          const vRes = await uploadProductVideoToStorage(videos[0], `batch-video-${nextCounterRef.current}`);
          if (vRes.videoUrl) sharedVideo = vRes.videoUrl;
        }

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
            created.push(
              createBatchQueueEntry({
                imageUrls: uploadedUrls,
                videoUrl: sharedVideo,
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

  const handleSplitGalleryColors = async () => {
    if (uploadingAny || splittingColors || imageUrls.length < 2) return;
    setSplittingColors(true);
    try {
      if (onSplitColors) {
        const res = await onSplitColors({
          imageUrls,
          videoUrl,
          categoryId: defaultCategoryId,
          stockQuantity: defaultStock,
          postToDiscord: defaultDiscord,
        });
        if (res?.ok) {
          setImageUrls([]);
          setVideoUrl('');
        }
      }
    } finally {
      setSplittingColors(false);
    }
  };

  const handleApplyVideoToDrafts = () => {
    if (!videoUrl) return;
    setQueue((prev) => applySharedVideoToQueueEntries(prev, videoUrl));
    setFeedback({
      type: 'success',
      text: 'Attached shared video to every queued color item.',
    });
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
            className={`adm-min-mode-btn ${uploadMode === 'split' ? 'is-active' : ''}`}
            onClick={() => setUploadMode('split')}
          >
            1 photo = 1 item
          </button>
          <button
            type="button"
            className={`adm-min-mode-btn ${uploadMode === 'colors' ? 'is-active' : ''}`}
            onClick={() => setUploadMode('colors')}
          >
            Split colors (AI)
          </button>
          <button
            type="button"
            className={`adm-min-mode-btn ${uploadMode === 'gallery' ? 'is-active' : ''}`}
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
                : uploadMode === 'colors'
                ? 'Drop color photos + 1 video — AI separates colors & keeps video on all'
                : uploadMode === 'split'
                ? 'Drop or select photos (+ optional shared video) — each queues automatically'
                : 'Drop photos & video for one item (or split colors below)'}
            </strong>
            <small>Supports drag-and-drop and Ctrl+V paste</small>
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
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {videoUrl && queue.some((it) => it.publishStatus !== 'published') && (
              <button
                type="button"
                className="adm-secondary-btn adm-btn-sm"
                disabled={uploadingAny}
                onClick={handleApplyVideoToDrafts}
              >
                <Video size={12} />
                <span>Apply video to all drafts</span>
              </button>
            )}
            {imageUrls.length >= 2 && onSplitColors && (
              <button
                type="button"
                className="adm-secondary-btn adm-btn-sm"
                disabled={uploadingAny || splittingColors}
                onClick={handleSplitGalleryColors}
              >
                <span>
                  {splittingColors
                    ? 'Separating colors...'
                    : `Split colors via AI (${imageUrls.length})`}
                </span>
              </button>
            )}
            <button
              type="button"
              className="adm-primary-btn adm-btn-sm"
              disabled={imageUrls.length === 0 || uploadingAny || splittingColors}
              onClick={handleQueueGalleryDraft}
            >
              <span>Queue item →</span>
            </button>
          </div>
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
                          ? 'Identifying item...'
                          : 'Product title'
                      }
                      value={item.name}
                      onChange={(e) =>
                        updateQueueItem(item.queueId, {
                          name: e.target.value,
                          nameAutoSeeded: false,
                        })
                      }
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

                      {item.videoUrl && (
                        <span>
                          · <Video size={11} /> Shared video
                        </span>
                      )}

                      {item.aiStatus === 'analyzing' && (
                        <span>
                          · <Loader2 size={11} className="adm-spin" /> AI filling
                        </span>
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
                            updateQueueItem(item.queueId, {
                              sku: e.target.value.toUpperCase(),
                              skuAutoSeeded: false,
                            })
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
