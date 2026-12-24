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
  Sparkles,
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
  computeSuggestedMrp,
  createBatchQueueEntry,
  isQueueEntryPublishable,
  partitionMediaFiles,
  summarizeBatchQueue,
} from '../../lib/batchQueue';
import {
  createCatalogProductRecord,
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
  onCatalogUpdated,
  onClose,
  setFeedback,
}) {
  const [step, setStep] = useState('upload'); // 'upload' | 'price'
  const [uploadMode, setUploadMode] = useState('split'); // 'split' (1 photo = 1 item) | 'gallery' (all photos = 1 item)
  const [isDragging, setIsDragging] = useState(false);
  const [imageUrls, setImageUrls] = useState([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [defaultCategoryId, setDefaultCategoryId] = useState('');
  const [defaultStock, setDefaultStock] = useState('5');
  const [defaultDiscord, setDefaultDiscord] = useState(true);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('');
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [onlyNeedsPrice, setOnlyNeedsPrice] = useState(false);
  const [batchPublishing, setBatchPublishing] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');

  const dropMediaInputRef = useRef(null);
  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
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
  const uploadingAny = uploadingPhotos || uploadingVideo;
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
        text: `Unsupported file(s): ${rejected.slice(0, 2).join(', ')}. Use JPEG/PNG/WebP or MP4/WebM.`,
      });
      return;
    }

    // Express 1-Photo-Per-Item Mode: queue every dropped photo immediately as its own item!
    if (uploadMode === 'split' && images.length > 0 && imageUrls.length === 0) {
      setUploadingPhotos(true);
      const createdEntries = [];
      let firstErr = '';

      try {
        for (let i = 0; i < images.length; i++) {
          const imgFile = images[i];
          const itemNum = nextCounterRef.current;
          nextCounterRef.current += 1;
          setUploadStatusText(`Uploading item ${i + 1} of ${images.length}...`);

          const { uploadedUrls, errors } = await uploadProductImagesToStorage(
            [imgFile],
            `batch-${itemNum}`,
            1
          );
          if (uploadedUrls.length > 0) {
            let pairedVideo = '';
            if (images.length === 1 && videos.length > 0) {
              setUploadingVideo(true);
              const vRes = await uploadProductVideoToStorage(videos[0], `batch-${itemNum}`);
              setUploadingVideo(false);
              if (vRes.videoUrl) pairedVideo = vRes.videoUrl;
            }
            createdEntries.push(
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

        if (createdEntries.length > 0) {
          setQueue((prev) => [...prev, ...createdEntries]);
          const videoSkipNote =
            images.length > 1 && videos.length > 0
              ? ' Switch to "Gallery (1 item)" to pair a video with multiple photos.'
              : '';
          setFeedback({
            type: 'success',
            text: `Queued ${createdEntries.length} separate item${
              createdEntries.length === 1 ? '' : 's'
            } — AI is filling details in the background!${videoSkipNote}`,
          });
        } else if (firstErr) {
          setFeedback({ type: 'error', text: firstErr });
        }
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to upload dropped photos.',
        });
      } finally {
        setUploadingPhotos(false);
        setUploadingVideo(false);
        setUploadStatusText('');
      }
      return;
    }

    // Gallery Mode (all dropped photos + video attach to the current item)
    if (images.length > 0) {
      if (remainingSlots <= 0) {
        setFeedback({ type: 'error', text: `Maximum ${MAX_PRODUCT_IMAGES} photos per item.` });
      } else {
        setUploadingPhotos(true);
        setUploadStatusText(`Uploading ${Math.min(images.length, remainingSlots)} photo(s)...`);
        try {
          const { uploadedUrls, errors, skippedForLimit } = await uploadProductImagesToStorage(
            images,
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
                  : `Uploaded ${uploadedUrls.length} photo(s) for Item #${nextCounterRef.current}. Drop more or click Next.`,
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
          setUploadStatusText('');
        }
      }
    }

    if (videos.length > 0) {
      setUploadingVideo(true);
      setUploadStatusText('Uploading video...');
      try {
        const { videoUrl: uploaded, error } = await uploadProductVideoToStorage(
          videos[0],
          `batch-${nextCounterRef.current}`
        );
        if (error || !uploaded) {
          setFeedback({ type: 'error', text: error || 'Unable to upload video.' });
        } else {
          setVideoUrl(uploaded);
          setVideoUrlInput('');
          setFeedback({
            type: 'success',
            text: `Video attached to Item #${nextCounterRef.current}. Click Next to queue AI auto-fill.`,
          });
        }
      } catch (err) {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to upload video.',
        });
      } finally {
        setUploadingVideo(false);
        setUploadStatusText('');
      }
    }
  };

  const handlePhotoFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (files.length === 0) return;
    await processMixedMediaFiles(files);
  };

  const handleVideoFile = async (e) => {
    const files = Array.from(e.target.files || []);
    if (videoInputRef.current) videoInputRef.current.value = '';
    if (files.length === 0) return;
    await processMixedMediaFiles(files);
  };

  const handleUnifiedDropFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (dropMediaInputRef.current) dropMediaInputRef.current.value = '';
    if (files.length === 0) return;
    await processMixedMediaFiles(files);
  };

  const handleZoneDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (uploadingAny) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) {
      await processMixedMediaFiles(files);
    }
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

  const handleAddPhotoUrl = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    if (!isSafeAssetImageUrl(clean)) {
      setFeedback({ type: 'error', text: 'Photo URL must start with https:// or /.' });
      return;
    }
    if (uploadMode === 'split' && imageUrls.length === 0) {
      const itemNum = nextCounterRef.current;
      nextCounterRef.current += 1;
      const entry = createBatchQueueEntry({
        imageUrls: [clean],
        categories,
        forcedCategoryId: defaultCategoryId,
        stockQuantity: defaultStock,
        postToDiscord: defaultDiscord,
        index: itemNum,
      });
      setQueue((prev) => [...prev, entry]);
      setUrlInput('');
      setFeedback({
        type: 'success',
        text: `Item #${itemNum} queued from URL — AI is filling details in the background.`,
      });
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
      forcedCategoryId: defaultCategoryId,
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
      imageUrls.length > 0 || (urlInput.trim() && isSafeAssetImageUrl(urlInput.trim()));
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

  const applyBulkCategory = (catId) => {
    if (!catId) return;
    setQueue((prev) =>
      prev.map((item) =>
        item.publishStatus === 'published'
          ? item
          : { ...item, categoryId: catId, categoryLocked: true }
      )
    );
    const catName = categories.find((c) => c.id === catId)?.name || 'Selected category';
    setFeedback({ type: 'success', text: `Updated category to "${catName}" on all draft items.` });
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
    if (updated === 0) {
      setFeedback({ type: 'error', text: 'Enter selling prices first before auto-filling MRP.' });
    } else {
      setFeedback({
        type: 'success',
        text: `Calculated +${pct}% MRP on ${updated} priced item${updated === 1 ? '' : 's'}.`,
      });
    }
  };

  const applyBulkStock = (qtyStr) => {
    const qty = Number(qtyStr);
    if (!Number.isInteger(qty) || qty < 0 || qty > 100000) return;
    setQueue((prev) =>
      prev.map((item) =>
        item.publishStatus === 'published' ? item : { ...item, stockQuantity: String(qty) }
      )
    );
    setFeedback({ type: 'success', text: `Set stock to ${qty} across all draft items.` });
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
      setBatchProgress(
        `Publishing ${i + 1} of ${candidates.length} (${target.name || 'Item'})...`
      );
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

  const visibleReviewQueue = useMemo(() => {
    if (!onlyNeedsPrice) return queue;
    return queue.filter(
      (item) => item.publishStatus !== 'published' && !String(item.sellingPrice || '').trim()
    );
  }, [queue, onlyNeedsPrice]);

  const handlePriceEnterJump = (e, currentQueueId) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const draftIds = visibleReviewQueue
      .filter((it) => it.publishStatus !== 'published')
      .map((it) => it.queueId);
    const idx = draftIds.indexOf(currentQueueId);
    if (idx !== -1 && idx + 1 < draftIds.length) {
      const nextInput = priceInputRefs.current.get(draftIds[idx + 1]);
      if (nextInput) {
        nextInput.focus();
        nextInput.select?.();
      }
    }
  };

  return (
    <div
      className="adm-panel adm-batch-panel"
      role="region"
      aria-label="Quick batch product uploader"
      onPaste={handleZonePaste}
    >
      <div className="adm-panel-head">
        <div>
          <h2>Quick Batch Upload · Express Queue</h2>
          <p className="adm-muted-note">
            Drop or select photos (1 item per photo, or multiple photos per item). Drafts auto-save
            locally while AI prepares titles, descriptions, and specs.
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
            1. Drop / Upload items
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={step === 'price'}
            className={`adm-filter-pill ${step === 'price' ? 'is-active' : ''}`}
            onClick={() => setStep('price')}
          >
            2. Price &amp; publish ({draftItemsCount})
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
          {/* Express vs Gallery Mode Selector */}
          <div className="adm-batch-mode-row">
            <div className="adm-filter-pills" role="group" aria-label="Batch upload mode">
              <button
                type="button"
                className={`adm-filter-pill ${uploadMode === 'split' ? 'is-active' : ''}`}
                onClick={() => setUploadMode('split')}
              >
                <Sparkles size={13} strokeWidth={1.6} />
                <span>Express: Each photo = 1 new item</span>
              </button>
              <button
                type="button"
                className={`adm-filter-pill ${uploadMode === 'gallery' ? 'is-active' : ''}`}
                onClick={() => setUploadMode('gallery')}
              >
                <Layers size={13} strokeWidth={1.6} />
                <span>Gallery: Multiple photos + video = 1 item</span>
              </button>
            </div>

            {uploadMode === 'gallery' && (
              <span className="adm-batch-item-tag">Item #{nextCounterRef.current}</span>
            )}
          </div>

          {/* Unified Drag & Drop + Paste Zone */}
          <input
            ref={dropMediaInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
            className="adm-hidden-file"
            onChange={handleUnifiedDropFiles}
          />
          <div
            className={`adm-batch-dropzone ${isDragging ? 'is-dragging' : ''}`}
            role="button"
            tabIndex={0}
            aria-label="Drop or select photos and videos"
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
            <Upload size={22} strokeWidth={1.5} />
            <strong>
              {uploadingAny
                ? uploadStatusText || 'Uploading media...'
                : uploadMode === 'split'
                ? 'Drop multiple item photos here — each photo queues automatically!'
                : `Drop photos & video for Item #${nextCounterRef.current} here`}
            </strong>
            <small>
              Drag &amp; drop, click to pick files, or press Ctrl+V to paste a screenshot.
            </small>
            <div className="adm-batch-drop-btns" onClick={(e) => e.stopPropagation()}>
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
                disabled={uploadingAny || (uploadMode === 'gallery' && remainingSlots <= 0)}
                onClick={() => photoInputRef.current?.click()}
              >
                <ImageIcon size={15} strokeWidth={1.5} />
                <span>
                  {uploadingPhotos
                    ? 'Uploading...'
                    : uploadMode === 'split'
                    ? 'Select photos (auto-queue all)'
                    : imageUrls.length > 0
                    ? `Add more photos (${imageUrls.length}/${MAX_PRODUCT_IMAGES})`
                    : 'Choose photos'}
                </span>
              </button>

              {uploadMode === 'gallery' && (
                <>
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
                    disabled={uploadingAny}
                    onClick={() => videoInputRef.current?.click()}
                  >
                    <Video size={15} strokeWidth={1.5} />
                    <span>{uploadingVideo ? 'Uploading video...' : videoUrl ? 'Replace video' : 'Add video'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Optional Paste URL row */}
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
              disabled={!urlInput.trim() || (uploadMode === 'gallery' && remainingSlots <= 0)}
              onClick={handleAddPhotoUrl}
            >
              <Plus size={15} strokeWidth={1.5} />
              <span>{uploadMode === 'split' ? 'Queue URL' : 'Add photo URL'}</span>
            </button>
          </div>

          {/* Gallery Mode Preview Tiles */}
          {uploadMode === 'gallery' && imageUrls.length > 0 && (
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
                      onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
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
          )}

          {/* Gallery Mode Video URL/Preview */}
          {uploadMode === 'gallery' && (
            <div className="adm-field">
              <div className="adm-url-add-group">
                <input
                  type="url"
                  maxLength={500}
                  placeholder="Optional: paste https:// MP4/WebM video URL..."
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
          )}

          {/* Batch Defaults (Category Lock + Stock + Discord) */}
          <div className="adm-batch-defaults-row">
            <label className="adm-batch-mini-field">
              <span>Batch category</span>
              <select
                className="adm-batch-bulk-select"
                value={defaultCategoryId}
                onChange={(e) => setDefaultCategoryId(e.target.value)}
              >
                <option value="">Auto-detect via AI</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>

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
            {uploadMode === 'gallery' && (
              <button
                type="button"
                className="adm-primary-btn"
                disabled={uploadingAny}
                onClick={handleQueueAndNext}
              >
                <ScanSearch size={16} strokeWidth={1.5} />
                <span>
                  {uploadingAny
                    ? 'Uploading media...'
                    : 'Next item \u2192 (Auto-fill in background)'}
                </span>
              </button>
            )}

            <button
              type="button"
              className={uploadMode === 'split' ? 'adm-primary-btn' : 'adm-secondary-btn'}
              disabled={uploadingAny}
              onClick={handleFinishUploading}
            >
              <span>
                Set prices &amp; publish ({draftItemsCount + (imageUrls.length > 0 ? 1 : 0)})
              </span>
              <ArrowRight size={15} strokeWidth={1.5} />
            </button>
          </div>

          {/* Live Compact Background Queue Strip with Inline Quick Price */}
          {queue.length > 0 && (
            <div className="adm-batch-live-strip" aria-live="polite">
              <div className="adm-batch-live-head">
                <strong>Queued items ({queue.length})</strong>
                <span className="adm-muted-note">
                  Enter ₹ price right here or switch to Step 2 when ready.
                </span>
              </div>
              <div className="adm-batch-live-list">
                {[...queue].reverse().map((item) => {
                  const isPublished = item.publishStatus === 'published';
                  return (
                    <div key={item.queueId} className="adm-batch-live-row">
                      <img src={item.imageUrls[0]} alt="" className="adm-batch-live-thumb" />
                      <div className="adm-batch-live-info">
                        <strong>
                          #{item.itemNumber} ·{' '}
                          {item.name
                            ? item.name
                            : item.aiStatus === 'failed'
                            ? 'Needs manual name'
                            : 'Identifying product...'}
                        </strong>
                        <small>
                          {item.imageUrls.length} photo{item.imageUrls.length === 1 ? '' : 's'}
                          {item.videoUrl ? ' + video' : ''}
                          {item.aiStatus === 'ready' && item.brand ? ` · ${item.brand}` : ''}
                          {item.aiError ? ` · ${item.aiError}` : ''}
                        </small>
                      </div>
                      <div className="adm-batch-inline-right">
                        {!isPublished && (
                          <input
                            type="number"
                            min={1}
                            step="any"
                            className="adm-batch-quick-price"
                            aria-label={`Quick price for item #${item.itemNumber}`}
                            placeholder="₹ Price"
                            value={item.sellingPrice}
                            onChange={(e) =>
                              updateQueueItem(item.queueId, {
                                sellingPrice: e.target.value,
                                publishError: '',
                              })
                            }
                          />
                        )}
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
                            ? item.sellingPrice
                              ? formatInr(Number(item.sellingPrice))
                              : 'AI Ready'
                            : item.aiStatus === 'failed'
                            ? 'Failed'
                            : 'Scanning...'}
                        </span>
                        {!isPublished && (
                          <button
                            type="button"
                            className="adm-mini-btn"
                            aria-label={`Remove item #${item.itemNumber}`}
                            onClick={() => removeQueueItem(item.queueId)}
                          >
                            <X size={13} strokeWidth={1.6} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Stage 2: Fast-Pricing & Publish */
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

              <button
                type="button"
                className={`adm-filter-pill ${onlyNeedsPrice ? 'is-active' : ''}`}
                disabled={batchPublishing}
                onClick={() => setOnlyNeedsPrice((prev) => !prev)}
              >
                <span>Needs price only ({summary.readyNeedsPrice + summary.failed})</span>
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
                  <span>Publish all priced ({summary.readyToPublish})</span>
                </>
              )}
            </button>
          </div>

          {draftItemsCount > 0 && (
            <div className="adm-batch-bulk-bar">
              <div className="adm-batch-bulk-group">
                <span className="adm-batch-bulk-label">Bulk actions:</span>
                <select
                  className="adm-batch-bulk-select"
                  aria-label="Apply category to all draft items"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyBulkCategory(e.target.value);
                    e.target.value = '';
                  }}
                >
                  <option value="">Set all category...</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  className="adm-secondary-btn adm-btn-sm"
                  onClick={() => applyBulkMrpMarkup(25)}
                >
                  +25% MRP
                </button>
                <button
                  type="button"
                  className="adm-secondary-btn adm-btn-sm"
                  onClick={() => applyBulkMrpMarkup(35)}
                >
                  +35% MRP
                </button>

                <select
                  className="adm-batch-bulk-select"
                  aria-label="Set stock on all draft items"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyBulkStock(e.target.value);
                    e.target.value = '';
                  }}
                >
                  <option value="">Set all stock...</option>
                  {[1, 2, 3, 5, 10, 20].map((n) => (
                    <option key={n} value={n}>
                      Stock: {n}
                    </option>
                  ))}
                </select>
              </div>
              <span className="adm-batch-price-hint">
                Tip: Press Enter inside Selling price to jump straight to the next item.
              </span>
            </div>
          )}

          {visibleReviewQueue.length === 0 ? (
            <div className="adm-gallery-empty">
              <Layers size={18} strokeWidth={1.5} />
              <span>
                {onlyNeedsPrice && queue.length > 0
                  ? 'All ready items already have a price! Click "Publish all priced" above.'
                  : 'No items in batch queue yet. Switch to Drop / Upload items to add your first item.'}
              </span>
            </div>
          ) : (
            <div className="adm-batch-review-list">
              {visibleReviewQueue.map((item) => {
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
                                  className={item.aiStatus === 'analyzing' ? 'adm-spin' : ''}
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
                          </label>

                          <label
                            className={`adm-field adm-batch-price-field ${
                              !isPublished && !item.sellingPrice ? 'is-needed' : ''
                            }`}
                          >
                            <span>Selling price (₹ INR) *</span>
                            <input
                              ref={(el) => {
                                if (el) priceInputRefs.current.set(item.queueId, el);
                                else priceInputRefs.current.delete(item.queueId);
                              }}
                              type="number"
                              disabled={isPublished || isPublishing}
                              min={1}
                              step="any"
                              placeholder="Enter ₹ amount"
                              value={item.sellingPrice}
                              onKeyDown={(e) => handlePriceEnterJump(e, item.queueId)}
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
