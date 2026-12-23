import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  ScanSearch,
  Star,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { formatInr } from '../../lib/currency';
import {
  buildGoogleLensSearchUrl,
  isSafeAssetImageUrl,
  isSafeAssetVideoUrl,
  MAX_PRODUCT_IMAGES,
} from '../../lib/security';
import {
  createBatchQueueEntry,
  isQueueEntryPublishable,
  summarizeBatchQueue,
} from '../../lib/batchQueue';
import {
  createCatalogProductRecord,
  uploadProductImagesToStorage,
  uploadProductVideoToStorage,
} from '../../lib/adminCatalogActions';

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
  const [step, setStep] = useState('upload'); // 'upload' | 'price'
  const [imageUrls, setImageUrls] = useState([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [defaultStock, setDefaultStock] = useState('5');
  const [defaultDiscord, setDefaultDiscord] = useState(true);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [batchPublishing, setBatchPublishing] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');

  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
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
  const uploadingAny = uploadingPhotos || uploadingVideo;
  const remainingSlots = Math.max(0, MAX_PRODUCT_IMAGES - imageUrls.length);

  const webhookByCatId = useMemo(() => {
    const map = new Map();
    for (const w of discordWebhooks || []) {
      if (w?.category_id) map.set(w.category_id, w);
    }
    return map;
  }, [discordWebhooks]);

  const handlePhotoFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (remainingSlots <= 0) {
      setFeedback({ type: 'error', text: `Maximum ${MAX_PRODUCT_IMAGES} photos per item.` });
      if (photoInputRef.current) photoInputRef.current.value = '';
      return;
    }

    setUploadingPhotos(true);
    try {
      const { uploadedUrls, errors, skippedForLimit } = await uploadProductImagesToStorage(
        files,
        `batch-${nextCounterRef.current}`,
        remainingSlots
      );
      if (uploadedUrls.length > 0) {
        setImageUrls((prev) => {
          const merged = [...prev];
          for (const u of uploadedUrls) {
            if (!merged.includes(u) && merged.length < MAX_PRODUCT_IMAGES) {
              merged.push(u);
            }
          }
          return merged;
        });
        setFeedback({
          type: 'success',
          text:
            skippedForLimit > 0
              ? `Uploaded ${uploadedUrls.length} photo(s) (${skippedForLimit} skipped over ${MAX_PRODUCT_IMAGES} max).`
              : `Uploaded ${uploadedUrls.length} photo(s) for Item #${nextCounterRef.current}. Add video or click Next.`,
        });
      }
      if (errors.length > 0) {
        setFeedback({ type: 'error', text: errors[0] });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload photos.',
      });
    } finally {
      setUploadingPhotos(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleAddPhotoUrl = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    if (!isSafeAssetImageUrl(clean)) {
      setFeedback({ type: 'error', text: 'Photo URL must start with https:// or /.' });
      return;
    }
    if (imageUrls.length >= MAX_PRODUCT_IMAGES) {
      setFeedback({ type: 'error', text: `Maximum ${MAX_PRODUCT_IMAGES} photos per item.` });
      return;
    }
    if (!imageUrls.includes(clean)) {
      setImageUrls((prev) => [...prev, clean]);
    }
    setUrlInput('');
  };

  const handleVideoFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingVideo(true);
    try {
      const { videoUrl: uploaded, error } = await uploadProductVideoToStorage(
        file,
        `batch-${nextCounterRef.current}`
      );
      if (error || !uploaded) {
        setFeedback({ type: 'error', text: error || 'Unable to upload video.' });
        return;
      }
      setVideoUrl(uploaded);
      setVideoUrlInput('');
      setFeedback({
        type: 'success',
        text: `Video attached to Item #${nextCounterRef.current}. Click Next to queue AI auto-fill.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload video.',
      });
    } finally {
      setUploadingVideo(false);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
  };

  const handleApplyVideoUrl = () => {
    const clean = videoUrlInput.trim();
    if (!clean) return;
    if (!isSafeAssetVideoUrl(clean)) {
      setFeedback({ type: 'error', text: 'Video URL must start with https:// or /.' });
      return;
    }
    setVideoUrl(clean);
    setVideoUrlInput('');
  };

  const enqueueCurrentComposer = () => {
    const pendingPhoto = urlInput.trim();
    const finalPhotos =
      pendingPhoto && isSafeAssetImageUrl(pendingPhoto) && !imageUrls.includes(pendingPhoto)
        ? [...imageUrls, pendingPhoto]
        : imageUrls;
    const pendingVid = videoUrlInput.trim();
    const finalVideo =
      videoUrl || (pendingVid && isSafeAssetVideoUrl(pendingVid) ? pendingVid : '');

    if (finalPhotos.length === 0) {
      return null;
    }

    const itemNum = nextCounterRef.current;
    nextCounterRef.current += 1;
    const entry = createBatchQueueEntry({
      imageUrls: finalPhotos,
      videoUrl: finalVideo,
      categories,
      stockQuantity: defaultStock,
      postToDiscord: defaultDiscord,
      index: itemNum,
    });

    setQueue((prev) => [...prev, entry]);
    setImageUrls([]);
    setVideoUrl('');
    setUrlInput('');
    setVideoUrlInput('');
    return entry;
  };

  const handleQueueAndNext = () => {
    if (uploadingAny) return;
    const added = enqueueCurrentComposer();
    if (!added) {
      setFeedback({
        type: 'error',
        text: 'Upload at least 1 photo before clicking Next.',
      });
      return;
    }
    setFeedback({
      type: 'success',
      text: `Item #${added.itemNumber} queued — AI is filling its details in the background. Upload the next item now.`,
    });
  };

  const handleFinishUploading = () => {
    if (uploadingAny) return;
    const hasPendingMedia =
      imageUrls.length > 0 ||
      (urlInput.trim() && isSafeAssetImageUrl(urlInput.trim()));
    if (hasPendingMedia) {
      enqueueCurrentComposer();
    }
    setStep('price');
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
        publishError: res.error || 'Could not publish item.',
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
      setFeedback({
        type: 'success',
        text: `${res.name} published (${res.photoCount} photos).${res.discordNote || ''}`,
      });
      onCatalogUpdated();
    } else {
      setFeedback({ type: 'error', text: res.error });
    }
  };

  const handlePublishAllPriced = async () => {
    if (batchPublishing) return;
    const candidates = queue.filter(isQueueEntryPublishable);
    if (candidates.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Enter a valid selling price (₹ INR) for at least one ready item first.',
      });
      return;
    }

    setBatchPublishing(true);
    let publishedCount = 0;
    let firstError = '';

    for (let i = 0; i < candidates.length; i++) {
      const target = candidates[i];
      setBatchProgress(`Publishing ${i + 1} of ${candidates.length} (${target.name || 'Item'})...`);
      const res = await publishSingleItem(target);
      if (res.ok) {
        publishedCount += 1;
      } else if (!firstError) {
        firstError = `${target.name || `Item #${target.itemNumber}`}: ${res.error}`;
      }
    }

    setBatchPublishing(false);
    setBatchProgress('');

    if (publishedCount > 0) {
      onCatalogUpdated();
    }

    if (firstError) {
      setFeedback({
        type: publishedCount > 0 ? 'success' : 'error',
        text:
          publishedCount > 0
            ? `Published ${publishedCount} of ${candidates.length} items. Issue on remaining: ${firstError}`
            : firstError,
      });
    } else {
      setFeedback({
        type: 'success',
        text: `Published all ${publishedCount} items to the live storefront & Discord webhooks.`,
      });
    }
  };

  const handleClearPublished = () => {
    setQueue((prev) => prev.filter((item) => item.publishStatus !== 'published'));
  };

  const draftItemsCount = queue.filter((item) => item.publishStatus !== 'published').length;

  return (
    <div className="adm-panel adm-batch-panel" role="region" aria-label="Quick batch product uploader">
      <div className="adm-panel-head">
        <div>
          <h2>Quick Batch Upload · AI Queue</h2>
          <p className="adm-muted-note">
            Upload each item&apos;s photos &amp; video, click Next while AI auto-fills specs in the background, then set selling prices at the end.
          </p>
        </div>
        <button type="button" className="adm-secondary-btn" onClick={onClose}>
          <X size={16} strokeWidth={1.5} />
          <span>Close batch</span>
        </button>
      </div>

      {/* Mode Switcher + Live Queue Counters */}
      <div className="adm-batch-steps-bar">
        <div className="adm-filter-pills" role="tablist" aria-label="Batch workflow step">
          <button
            type="button"
            role="tab"
            aria-selected={step === 'upload'}
            className={`adm-filter-pill ${step === 'upload' ? 'is-active' : ''}`}
            onClick={() => setStep('upload')}
          >
            1. Upload photos &amp; video
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={step === 'price'}
            className={`adm-filter-pill ${step === 'price' ? 'is-active' : ''}`}
            onClick={() => setStep('price')}
          >
            2. Set selling prices &amp; publish ({draftItemsCount})
          </button>
        </div>

        <div className="adm-batch-telemetry">
          {summary.inProgress > 0 && (
            <span className="adm-pill adm-pill-pending">
              <Loader2 size={12} className="adm-spin" />
              <span>{summary.inProgress} analyzing</span>
            </span>
          )}
          {summary.readyNeedsPrice > 0 && (
            <span className="adm-pill adm-pill-processing">
              {summary.readyNeedsPrice} need price
            </span>
          )}
          {summary.readyToPublish > 0 && (
            <span className="adm-pill adm-pill-confirmed">
              {summary.readyToPublish} priced &amp; ready
            </span>
          )}
          {summary.published > 0 && (
            <span className="adm-pill adm-pill-delivered">
              {summary.published} published
            </span>
          )}
        </div>
      </div>

      {step === 'upload' ? (
        <div className="adm-batch-composer">
          <div className="adm-batch-composer-head">
            <span className="adm-batch-item-tag">Item #{nextCounterRef.current}</span>
            <span className="adm-muted-note">
              Skip typing titles or descriptions — AI &amp; Google Lens fill them as soon as you click Next.
            </span>
          </div>

          {/* Photo Picker & Preview Grid */}
          <div className="adm-field">
            <span>
              Photos ({imageUrls.length} / {MAX_PRODUCT_IMAGES}) — first photo is main cover
            </span>

            <div className="adm-gallery-controls">
              <input
                ref={photoInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="adm-hidden-file"
                onChange={handlePhotoFiles}
              />
              <button
                type="button"
                className="adm-primary-btn"
                disabled={uploadingPhotos || remainingSlots <= 0}
                onClick={() => photoInputRef.current?.click()}
              >
                <Upload size={15} strokeWidth={1.5} />
                <span>
                  {uploadingPhotos
                    ? 'Uploading photos...'
                    : remainingSlots <= 0
                    ? 'Max photos reached'
                    : imageUrls.length > 0
                    ? 'Add more photos'
                    : 'Upload photos'}
                </span>
              </button>

              <div className="adm-url-add-group">
                <input
                  type="url"
                  maxLength={500}
                  placeholder="Or paste https:// photo URL..."
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPhotoUrl();
                    }
                  }}
                />
                <button
                  type="button"
                  className="adm-secondary-btn"
                  disabled={!urlInput.trim() || remainingSlots <= 0}
                  onClick={handleAddPhotoUrl}
                >
                  <Plus size={15} strokeWidth={1.5} />
                  <span>Add URL</span>
                </button>
              </div>
            </div>

            {imageUrls.length > 0 ? (
              <div className="adm-gallery-grid">
                {imageUrls.map((url, idx) => (
                  <div
                    key={`${url}-${idx}`}
                    className={`adm-gallery-tile ${idx === 0 ? 'is-cover' : ''}`}
                  >
                    <div className="adm-gallery-thumb">
                      <img src={url} alt={`Queued item preview ${idx + 1}`} />
                      {idx === 0 && <span className="adm-cover-tag">Cover</span>}
                      <button
                        type="button"
                        className="adm-tile-remove"
                        aria-label={`Remove photo ${idx + 1}`}
                        onClick={() =>
                          setImageUrls((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X size={13} strokeWidth={1.75} />
                      </button>
                    </div>
                    <div className="adm-gallery-tile-actions">
                      <button
                        type="button"
                        className="adm-mini-btn"
                        aria-label="Move photo left"
                        disabled={idx === 0}
                        onClick={() => {
                          setImageUrls((prev) => {
                            const next = [...prev];
                            const [moved] = next.splice(idx, 1);
                            next.splice(idx - 1, 0, moved);
                            return next;
                          });
                        }}
                      >
                        <ChevronLeft size={14} strokeWidth={1.5} />
                      </button>
                      {idx > 0 ? (
                        <button
                          type="button"
                          className="adm-mini-btn adm-mini-cover"
                          onClick={() => {
                            setImageUrls((prev) => {
                              const next = [...prev];
                              const [picked] = next.splice(idx, 1);
                              next.unshift(picked);
                              return next;
                            });
                          }}
                        >
                          <Star size={12} strokeWidth={1.5} />
                          <span>Cover</span>
                        </button>
                      ) : (
                        <span className="adm-mini-label">Main</span>
                      )}
                      <button
                        type="button"
                        className="adm-mini-btn"
                        aria-label="Move photo right"
                        disabled={idx === imageUrls.length - 1}
                        onClick={() => {
                          setImageUrls((prev) => {
                            const next = [...prev];
                            const [moved] = next.splice(idx, 1);
                            next.splice(idx + 1, 0, moved);
                            return next;
                          });
                        }}
                      >
                        <ChevronRight size={14} strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="adm-gallery-empty">
                <ImageIcon size={18} strokeWidth={1.5} />
                <span>Select 1 or more photos of the item, optionally attach a video, then click Next.</span>
              </div>
            )}
          </div>

          {/* Optional Video Upload */}
          <div className="adm-field">
            <span>Product video (optional · MP4, WebM, MOV up to 50 MB)</span>
            <div className="adm-gallery-controls">
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="adm-hidden-file"
                onChange={handleVideoFile}
              />
              <button
                type="button"
                className="adm-secondary-btn"
                disabled={uploadingVideo}
                onClick={() => videoInputRef.current?.click()}
              >
                <Video size={15} strokeWidth={1.5} />
                <span>
                  {uploadingVideo
                    ? 'Uploading video...'
                    : videoUrl
                    ? 'Replace video'
                    : 'Upload video'}
                </span>
              </button>

              <div className="adm-url-add-group">
                <input
                  type="url"
                  maxLength={500}
                  placeholder="Or paste https:// MP4/WebM video URL..."
                  value={videoUrl || videoUrlInput}
                  disabled={uploadingVideo}
                  onChange={(e) => {
                    if (videoUrl) setVideoUrl(e.target.value);
                    else setVideoUrlInput(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !videoUrl) {
                      e.preventDefault();
                      handleApplyVideoUrl();
                    }
                  }}
                />
                {!videoUrl && videoUrlInput.trim() && (
                  <button
                    type="button"
                    className="adm-secondary-btn"
                    onClick={handleApplyVideoUrl}
                  >
                    <Plus size={15} strokeWidth={1.5} />
                    <span>Attach</span>
                  </button>
                )}
                {videoUrl && (
                  <button
                    type="button"
                    className="adm-secondary-btn adm-danger-ghost"
                    disabled={uploadingVideo}
                    onClick={() => {
                      setVideoUrl('');
                      setVideoUrlInput('');
                    }}
                  >
                    <X size={15} strokeWidth={1.5} />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>

            {videoUrl && (
              <div className="adm-video-preview-card">
                <video
                  src={videoUrl}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  className="adm-video-player"
                />
              </div>
            )}
          </div>

          {/* Defaults + Next Item / Finish Actions */}
          <div className="adm-batch-defaults-row">
            <label className="adm-batch-mini-field">
              <span>Default stock qty</span>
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
              <span>Post to category Discord webhook when published</span>
            </label>
          </div>

          <div className="adm-batch-cta-bar">
            <button
              type="button"
              className="adm-primary-btn"
              disabled={uploadingAny || (imageUrls.length === 0 && !urlInput.trim())}
              onClick={handleQueueAndNext}
            >
              <ScanSearch size={16} strokeWidth={1.5} />
              <span>Next item &rarr; (Auto-fill in background)</span>
            </button>

            {(queue.length > 0 || imageUrls.length > 0) && (
              <button
                type="button"
                className="adm-secondary-btn"
                disabled={uploadingAny}
                onClick={handleFinishUploading}
              >
                <span>
                  Finish &amp; enter prices ({draftItemsCount + (imageUrls.length > 0 ? 1 : 0)})
                </span>
                <ArrowRight size={15} strokeWidth={1.5} />
              </button>
            )}
          </div>

          {/* Live Compact Background Queue Strip */}
          {queue.length > 0 && (
            <div className="adm-batch-live-strip" aria-live="polite">
              <div className="adm-batch-live-head">
                <strong>Background queue ({queue.length})</strong>
                <span className="adm-muted-note">
                  Keep uploading next items while AI completes details above.
                </span>
              </div>
              <div className="adm-batch-live-list">
                {[...queue].reverse().map((item) => (
                  <div key={item.queueId} className="adm-batch-live-row">
                    <img
                      src={item.imageUrls[0]}
                      alt=""
                      className="adm-batch-live-thumb"
                    />
                    <div className="adm-batch-live-info">
                      <strong>
                        #{item.itemNumber} ·{' '}
                        {item.name
                          ? item.name
                          : item.aiStatus === 'failed'
                          ? 'Needs manual review'
                          : 'Identifying product...'}
                      </strong>
                      <small>
                        {item.imageUrls.length} photo{item.imageUrls.length === 1 ? '' : 's'}
                        {item.videoUrl ? ' + video' : ''}
                        {item.aiStatus === 'ready' && item.brand ? ` · ${item.brand}` : ''}
                        {item.aiError ? ` · ${item.aiError}` : ''}
                      </small>
                    </div>
                    <span
                      className={`adm-pill ${
                        item.publishStatus === 'published'
                          ? 'adm-pill-delivered'
                          : item.aiStatus === 'ready'
                          ? 'adm-pill-confirmed'
                          : item.aiStatus === 'failed'
                          ? 'adm-pill-rejected'
                          : 'adm-pill-pending'
                      }`}
                    >
                      {item.publishStatus === 'published'
                        ? 'Published'
                        : item.aiStatus === 'ready'
                        ? item.sellingPrice
                          ? formatInr(Number(item.sellingPrice))
                          : 'Needs price'
                        : item.aiStatus === 'failed'
                        ? 'Retry / Edit'
                        : 'AI scanning...'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Stage 2: Set Selling Prices & Publish */
        <div className="adm-batch-price-stage">
          <div className="adm-batch-stage-toolbar">
            <div className="adm-batch-stage-actions">
              <button
                type="button"
                className="adm-secondary-btn"
                disabled={batchPublishing}
                onClick={() => setStep('upload')}
              >
                <Plus size={15} strokeWidth={1.5} />
                <span>Add more items</span>
              </button>

              {summary.published > 0 && (
                <button
                  type="button"
                  className="adm-secondary-btn"
                  disabled={batchPublishing}
                  onClick={handleClearPublished}
                >
                  <span>Clear published ({summary.published})</span>
                </button>
              )}
            </div>

            <button
              type="button"
              className="adm-primary-btn"
              disabled={batchPublishing || summary.readyToPublish === 0}
              onClick={handlePublishAllPriced}
            >
              {batchPublishing ? (
                <>
                  <Loader2 size={15} className="adm-spin" />
                  <span>{batchProgress || 'Publishing...'}</span>
                </>
              ) : (
                <>
                  <Check size={16} strokeWidth={1.5} />
                  <span>
                    Publish all priced ({summary.readyToPublish})
                  </span>
                </>
              )}
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="adm-gallery-empty">
              <Layers size={18} strokeWidth={1.5} />
              <span>No items in batch queue yet. Switch to Upload photos &amp; video to add your first item.</span>
            </div>
          ) : (
            <div className="adm-batch-review-list">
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
                    className={`adm-batch-card ${isPublished ? 'is-published' : ''}`}
                  >
                    <div className="adm-batch-card-main">
                      <div className="adm-batch-card-media">
                        <img
                          src={item.imageUrls[0]}
                          alt={item.name || `Item ${item.itemNumber}`}
                        />
                        <span className="adm-batch-media-badge">
                          {item.imageUrls.length}p{item.videoUrl ? ' + vid' : ''}
                        </span>
                      </div>

                      <div className="adm-batch-card-fields">
                        <div className="adm-batch-card-top">
                          <div className="adm-batch-card-title-row">
                            <span className="adm-batch-item-tag">#{item.itemNumber}</span>
                            <span
                              className={`adm-pill ${
                                isPublished
                                  ? 'adm-pill-delivered'
                                  : item.aiStatus === 'ready'
                                  ? 'adm-pill-confirmed'
                                  : item.aiStatus === 'failed'
                                  ? 'adm-pill-rejected'
                                  : 'adm-pill-pending'
                              }`}
                            >
                              {isPublished
                                ? 'Published'
                                : item.aiStatus === 'ready'
                                ? `AI Ready · ${item.aiProvider}`
                                : item.aiStatus === 'failed'
                                ? 'AI failed'
                                : 'AI scanning...'}
                            </span>
                            {selectedCat && (
                              <span className="adm-muted-note">{selectedCat.name}</span>
                            )}
                          </div>

                          {!isPublished && (
                            <div className="adm-batch-card-utils">
                              <button
                                type="button"
                                className="adm-secondary-btn adm-btn-sm"
                                disabled={
                                  isPublishing ||
                                  item.aiStatus === 'analyzing' ||
                                  item.aiStatus === 'queued'
                                }
                                onClick={() => onRetryAi(item.queueId)}
                              >
                                <RefreshCw
                                  size={13}
                                  strokeWidth={1.5}
                                  className={
                                    item.aiStatus === 'analyzing' ? 'adm-spin' : ''
                                  }
                                />
                                <span>
                                  {item.aiStatus === 'analyzing' ? 'Scanning...' : 'Retry AI'}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="adm-secondary-btn adm-btn-sm"
                                onClick={() => toggleExpand(item.queueId)}
                              >
                                {isExpanded ? (
                                  <ChevronUp size={14} strokeWidth={1.5} />
                                ) : (
                                  <ChevronDown size={14} strokeWidth={1.5} />
                                )}
                                <span>{isExpanded ? 'Hide info' : 'Edit info & specs'}</span>
                              </button>
                              <button
                                type="button"
                                className="adm-secondary-btn adm-btn-sm adm-danger-ghost"
                                disabled={isPublishing}
                                aria-label={`Remove item #${item.itemNumber}`}
                                onClick={() => removeQueueItem(item.queueId)}
                              >
                                <Trash2 size={13} strokeWidth={1.5} />
                              </button>
                            </div>
                          )}
                        </div>

                        {item.aiError && !isPublished && (
                          <p className="adm-batch-inline-warn">{item.aiError}</p>
                        )}
                        {item.publishError && !isPublished && (
                          <p className="adm-batch-inline-err">{item.publishError}</p>
                        )}

                        {/* Quick Summary + Prominent Price Row */}
                        <div className="adm-batch-card-grid">
                          <label className="adm-field adm-batch-name-field">
                            <span>Product name</span>
                            <input
                              type="text"
                              disabled={isPublished || isPublishing}
                              maxLength={120}
                              placeholder={
                                item.aiStatus === 'analyzing' || item.aiStatus === 'queued'
                                  ? 'AI is identifying...'
                                  : 'Enter product title'
                              }
                              value={item.name}
                              onChange={(e) =>
                                updateQueueItem(item.queueId, { name: e.target.value })
                              }
                            />
                          </label>

                          <label className="adm-field">
                            <span>Category</span>
                            <select
                              disabled={isPublished || isPublishing}
                              value={item.categoryId}
                              onChange={(e) =>
                                updateQueueItem(item.queueId, { categoryId: e.target.value })
                              }
                            >
                              <option value="">Uncategorized</option>
                              {categories.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.name}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label
                            className={`adm-field adm-batch-price-field ${
                              !isPublished && !item.sellingPrice ? 'is-needed' : ''
                            }`}
                          >
                            <span>Selling price (₹ INR) *</span>
                            <input
                              type="number"
                              disabled={isPublished || isPublishing}
                              min={1}
                              step="any"
                              placeholder="Enter ₹ amount"
                              value={item.sellingPrice}
                              onChange={(e) =>
                                updateQueueItem(item.queueId, {
                                  sellingPrice: e.target.value,
                                  publishError: '',
                                })
                              }
                            />
                          </label>

                          <label className="adm-field">
                            <span>MRP (₹, opt.)</span>
                            <input
                              type="number"
                              disabled={isPublished || isPublishing}
                              min={1}
                              step="any"
                              placeholder="Optional"
                              value={item.originalPrice}
                              onChange={(e) =>
                                updateQueueItem(item.queueId, { originalPrice: e.target.value })
                              }
                            />
                          </label>

                          <label className="adm-field adm-batch-stock-field">
                            <span>Stock</span>
                            <input
                              type="number"
                              disabled={isPublished || isPublishing}
                              min={0}
                              max={100000}
                              value={item.stockQuantity}
                              onChange={(e) =>
                                updateQueueItem(item.queueId, { stockQuantity: e.target.value })
                              }
                            />
                          </label>

                          {!isPublished && (
                            <div className="adm-batch-publish-cell">
                              <button
                                type="button"
                                className="adm-primary-btn adm-batch-one-btn"
                                disabled={!canPublish || batchPublishing}
                                onClick={() => handlePublishOne(item)}
                              >
                                <Check size={14} strokeWidth={1.5} />
                                <span>{isPublishing ? 'Saving...' : 'Publish'}</span>
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Collapsible Full Info / Specs Preview */}
                        {isExpanded && (
                          <div className="adm-batch-expanded">
                            <div className="adm-product-form-grid">
                              <label className="adm-field">
                                <span>Brand</span>
                                <input
                                  type="text"
                                  disabled={isPublished}
                                  maxLength={60}
                                  value={item.brand}
                                  onChange={(e) =>
                                    updateQueueItem(item.queueId, { brand: e.target.value })
                                  }
                                />
                              </label>

                              <label className="adm-field">
                                <span>SKU</span>
                                <input
                                  type="text"
                                  disabled={isPublished}
                                  maxLength={40}
                                  value={item.sku}
                                  onChange={(e) =>
                                    updateQueueItem(item.queueId, {
                                      sku: e.target.value.toUpperCase(),
                                    })
                                  }
                                />
                              </label>

                              <label className="adm-field adm-full-span">
                                <span>Short subtitle</span>
                                <input
                                  type="text"
                                  disabled={isPublished}
                                  maxLength={260}
                                  value={item.shortDescription}
                                  onChange={(e) =>
                                    updateQueueItem(item.queueId, {
                                      shortDescription: e.target.value,
                                    })
                                  }
                                />
                              </label>

                              <label className="adm-field adm-full-span">
                                <span>Full description</span>
                                <textarea
                                  rows={5}
                                  disabled={isPublished}
                                  maxLength={4000}
                                  value={item.fullDescription}
                                  onChange={(e) =>
                                    updateQueueItem(item.queueId, {
                                      fullDescription: e.target.value,
                                    })
                                  }
                                />
                              </label>

                              <label className="adm-field adm-full-span">
                                <span>Key specifications (one per line)</span>
                                <textarea
                                  rows={5}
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
                                    updateQueueItem(item.queueId, {
                                      postToDiscord: e.target.checked,
                                    })
                                  }
                                />
                                <span>
                                  Post to Discord (
                                  {catHook?.is_enabled && catHook?.webhook_url
                                    ? `${selectedCat?.name || 'Category'} webhook ready`
                                    : 'no active webhook'}
                                  )
                                </span>
                              </label>

                              {lensUrl && (
                                <a
                                  href={lensUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="adm-secondary-btn adm-btn-sm"
                                >
                                  <ExternalLink size={13} strokeWidth={1.5} />
                                  <span>Open in Google Lens</span>
                                </a>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
