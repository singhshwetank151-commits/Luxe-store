import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  History,
  Image as ImageIcon,
  Minus,
  Plus,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { formatInr } from '../../lib/currency';
import {
  buildInventoryCsv,
  getDiscountPercent,
  getNormalizedInventory,
  summarizeAdminCatalog,
} from '../../lib/inventorySummary';
import { supabase } from '../../lib/supabase';
import {
  ALLOWED_PROOF_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_PRODUCT_IMAGES,
  MAX_PROOF_FILE_BYTES,
  MAX_VIDEO_FILE_BYTES,
  buildGoogleLensSearchUrl,
  isSafeAssetImageUrl,
  normalizeLensAutofillResult,
  slugifyProductName,
  validateInventoryAdjustment,
  validateProductInput,
  withNetworkGuard,
} from '../../lib/security';

function getExt(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function getVideoExt(mime, fileName = '') {
  if (mime === 'video/webm' || /\.webm$/i.test(fileName)) return 'webm';
  if (mime === 'video/quicktime' || /\.mov$/i.test(fileName)) return 'mov';
  return 'mp4';
}

function makeSuggestedSku(name) {
  const base = slugifyProductName(name || 'watch')
    .replace(/-/g, '')
    .slice(0, 6)
    .toUpperCase();
  const suffix = String(Math.floor(100 + Math.random() * 900));
  return `LS-${base || 'TIME'}-${suffix}`;
}

function extractOrderedProductImages(prod) {
  const rows = Array.isArray(prod?.product_images)
    ? [...prod.product_images].sort((a, b) => {
        if (Boolean(b.is_primary) !== Boolean(a.is_primary)) {
          return b.is_primary ? 1 : -1;
        }
        return (a.display_order ?? 0) - (b.display_order ?? 0);
      })
    : [];
  const urls = [];
  const seen = new Set();
  for (const img of rows) {
    const u = String(img?.image_url || '').trim();
    if (u && !seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  }
  const main = String(prod?.main_image_url || '').trim();
  if (main && !seen.has(main)) {
    urls.unshift(main);
  }
  return urls.slice(0, MAX_PRODUCT_IMAGES);
}

function createEmptyDraft(categories) {
  return {
    id: null,
    name: '',
    brand: 'Luxe Store',
    sku: makeSuggestedSku('luxe'),
    categoryId: categories[0]?.id || '',
    sellingPrice: '',
    originalPrice: '',
    stockQuantity: '5',
    lowStockThreshold: '2',
    shortDescription: '',
    fullDescription: '',
    imageUrls: [],
    videoUrl: '',
    status: 'active',
    specsText: 'Mechanical Automatic\nSapphire Crystal\n100m Water Resistance',
    postToDiscord: true,
  };
}

async function dispatchDiscordProductWebhook(productId) {
  if (!supabase || !productId) return { ok: false, skipped: true };
  try {
    const { data, error } = await withNetworkGuard(
      supabase.functions.invoke('discord-webhook-notify', {
        body: { action: 'publish_product', productId },
      }),
      18000
    );
    if (error || !data?.ok) {
      let msg = data?.error || error?.message || 'Discord webhook delivery failed.';
      try {
        if (error?.context && typeof error.context.json === 'function') {
          const errJson = await error.context.json();
          if (errJson?.error) msg = errJson.error;
        }
      } catch {
        // Keep base message
      }
      return { ok: false, error: msg };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Discord webhook delivery failed.',
    };
  }
}

function ProductEditorForm({
  initialDraft,
  categories,
  discordWebhooks = [],
  onCancel,
  onSaved,
  setFeedback,
}) {
  const isEditing = Boolean(initialDraft?.id);
  const [form, setForm] = useState(initialDraft);
  const [urlInput, setUrlInput] = useState('');
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [identifyingImage, setIdentifyingImage] = useState(false);
  const [autoLensOnUpload, setAutoLensOnUpload] = useState(!isEditing);
  const [lensInfo, setLensInfo] = useState(null);
  const [lensStatus, setLensStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const videoFileRef = useRef(null);
  const priceInputRef = useRef(null);
  const latestVideoUrlRef = useRef(initialDraft?.videoUrl || '');
  const lookupSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lookupSeqRef.current += 1;
    };
  }, []);

  const uploadingImage = uploadingCount > 0;
  const uploadingAny = uploadingImage || uploadingVideo;
  const imageUrls = Array.isArray(form.imageUrls) ? form.imageUrls : [];
  const remainingSlots = Math.max(0, MAX_PRODUCT_IMAGES - imageUrls.length);
  const coverImageUrl = imageUrls[0] || '';
  const typedUrlCandidate = urlInput.trim();
  const pendingTypedImageUrl =
    /^https:\/\/[^\s<>]+$/i.test(typedUrlCandidate) && isSafeAssetImageUrl(typedUrlCandidate)
      ? typedUrlCandidate
      : '';
  const effectiveLensUrl = coverImageUrl || pendingTypedImageUrl;
  const manualLensUrl = buildGoogleLensSearchUrl(effectiveLensUrl);

  const updateField = (key, value) => {
    if (key === 'videoUrl') {
      latestVideoUrlRef.current = value || '';
    }
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const setBothStatus = (next) => {
    setLensStatus(next);
    setFeedback(next);
  };

  const runLensLookup = async (targetUrl, { mode = 'manual' } = {}) => {
    if (!supabase) return;
    const cleanUrl = String(targetUrl || '').trim();
    if (!/^https:\/\/[^\s<>]+$/i.test(cleanUrl)) {
      if (mode === 'manual') {
        setBothStatus({
          type: 'error',
          text: 'Upload a photo or paste a public https:// image URL before identifying with AI & Google Lens.',
        });
      }
      return;
    }

    lookupSeqRef.current += 1;
    const seq = lookupSeqRef.current;
    setIdentifyingImage(true);
    setBothStatus({
      type: 'loading',
      text: 'Scanning image with Google Lens & AI to generate title, specs, and description...',
    });

    try {
      const { data, error: fnErr } = await withNetworkGuard(
        supabase.functions.invoke('lens-ai-lookup', {
          body: { imageUrl: cleanUrl },
        }),
        32000
      );

      if (!mountedRef.current || lookupSeqRef.current !== seq) return;

      if (fnErr || !data?.ok) {
        let serverError = data?.error || '';
        if (!serverError && fnErr?.context && typeof fnErr.context.json === 'function') {
          try {
            const errJson = await fnErr.context.json();
            serverError = errJson?.error || '';
          } catch {
            // Ignore malformed error body
          }
        }
        setBothStatus({
          type: 'error',
          text: serverError || fnErr?.message || 'AI visual lookup failed. You can still fill details manually.',
        });
        return;
      }

      const ai = normalizeLensAutofillResult(data, categories);
      if (!ai.name) {
        setBothStatus({
          type: 'error',
          text: 'AI could not identify this timepiece clearly. Try a sharper dial photo or fill manually.',
        });
        return;
      }

      setForm((prev) => {
        const shouldFillName = mode === 'manual' || !prev.name.trim();
        const shouldFillBrand =
          mode === 'manual' || !prev.brand.trim() || prev.brand.trim() === 'Luxe Store';
        const nextName = shouldFillName ? ai.name : prev.name;
        const nextBrand = shouldFillBrand && ai.brand ? ai.brand : prev.brand;
        const hasDefaultSku = /^LS-(LUXE|TIME)-\d{3}$/.test(prev.sku || '');
        const nextSku = hasDefaultSku ? makeSuggestedSku(nextName || nextBrand) : prev.sku;

        return {
          ...prev,
          name: nextName,
          brand: nextBrand,
          sku: nextSku,
          categoryId: ai.categoryId || prev.categoryId,
          shortDescription:
            mode === 'manual' || !prev.shortDescription.trim()
              ? ai.shortDescription || prev.shortDescription
              : prev.shortDescription,
          fullDescription:
            mode === 'manual' || !prev.fullDescription.trim()
              ? ai.fullDescription || prev.fullDescription
              : prev.fullDescription,
          specsText:
            mode === 'manual' || !isEditing
              ? ai.specsText || prev.specsText
              : prev.specsText,
        };
      });

      setLensInfo({
        provider: ai.provider,
        confidence: ai.confidence,
        matches: ai.matches,
        googleLensUrl: ai.googleLensUrl || buildGoogleLensSearchUrl(cleanUrl),
      });

      setBothStatus({
        type: 'success',
        text: `Auto-filled details for ${ai.name} (${ai.provider}). Just enter the Selling price (₹ INR) and save.`,
      });

      if (!form.sellingPrice) {
        window.setTimeout(() => {
          priceInputRef.current?.focus();
        }, 60);
      }
    } catch (err) {
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      setBothStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reach AI Lens lookup service.',
      });
    } finally {
      if (mountedRef.current && lookupSeqRef.current === seq) {
        setIdentifyingImage(false);
      }
    }
  };

  const handleManualLensClick = () => {
    if (!coverImageUrl && pendingTypedImageUrl) {
      updateField('imageUrls', [pendingTypedImageUrl]);
      setUrlInput('');
      runLensLookup(pendingTypedImageUrl, { mode: 'manual' });
      return;
    }
    runLensLookup(coverImageUrl, { mode: 'manual' });
  };

  const handleAddImageUrl = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    if (!isSafeAssetImageUrl(clean)) {
      setFeedback({ type: 'error', text: 'Photo URL must be an https:// URL or relative path.' });
      return;
    }
    if (imageUrls.includes(clean)) {
      setUrlInput('');
      return;
    }
    if (imageUrls.length >= MAX_PRODUCT_IMAGES) {
      setFeedback({ type: 'error', text: `Maximum ${MAX_PRODUCT_IMAGES} photos per timepiece.` });
      return;
    }
    const isFirstPhoto = imageUrls.length === 0;
    updateField('imageUrls', [...imageUrls, clean]);
    setUrlInput('');
    if (isFirstPhoto && autoLensOnUpload && !form.name.trim() && !form.fullDescription.trim()) {
      runLensLookup(clean, { mode: 'auto' });
    }
  };

  const handleSetPrimary = (index) => {
    if (index <= 0 || index >= imageUrls.length) return;
    const next = [...imageUrls];
    const [picked] = next.splice(index, 1);
    next.unshift(picked);
    updateField('imageUrls', next);
  };

  const handleMovePhoto = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= imageUrls.length) return;
    const next = [...imageUrls];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    updateField('imageUrls', next);
  };

  const handleRemovePhoto = (index) => {
    updateField(
      'imageUrls',
      imageUrls.filter((_, i) => i !== index)
    );
  };

  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || !supabase) return;

    if (remainingSlots <= 0) {
      setFeedback({ type: 'error', text: `Maximum ${MAX_PRODUCT_IMAGES} photos per timepiece.` });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    const toUpload = files.slice(0, remainingSlots);
    const skippedForLimit = files.length - toUpload.length;
    const validFiles = [];

    for (const file of toUpload) {
      if (!ALLOWED_PROOF_MIME_TYPES.includes(file.type)) {
        setFeedback({ type: 'error', text: `${file.name}: only JPEG, PNG, or WebP images are allowed.` });
        continue;
      }
      if (file.size > MAX_PROOF_FILE_BYTES) {
        setFeedback({ type: 'error', text: `${file.name}: image must be 5 MB or smaller.` });
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    setUploadingCount(validFiles.length);
    const uploadedUrls = [];
    let lastErr = '';

    try {
      const slug = slugifyProductName(form.name || form.sku || 'watch') || 'watch';
      const batchTs = Date.now();

      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];
        const path = `catalog/${slug}-${batchTs}-${i + 1}.${getExt(file.type)}`;
        const { error: uploadErr } = await withNetworkGuard(
          supabase.storage.from('product-images').upload(path, file, {
            contentType: file.type,
            upsert: false,
          }),
          25000
        );
        if (uploadErr) {
          lastErr = uploadErr.message;
          continue;
        }
        const { data: pub } = supabase.storage.from('product-images').getPublicUrl(path);
        if (pub?.publicUrl) {
          uploadedUrls.push(pub.publicUrl);
        }
      }

      if (uploadedUrls.length > 0) {
        const hadPhotosBefore = imageUrls.length > 0;
        setForm((prev) => {
          const prevUrls = Array.isArray(prev.imageUrls) ? prev.imageUrls : [];
          const merged = [...prevUrls];
          for (const u of uploadedUrls) {
            if (!merged.includes(u) && merged.length < MAX_PRODUCT_IMAGES) {
              merged.push(u);
            }
          }
          return { ...prev, imageUrls: merged };
        });

        const shouldAutoLookup =
          !hadPhotosBefore &&
          autoLensOnUpload &&
          !form.name.trim() &&
          !form.fullDescription.trim();

        if (shouldAutoLookup) {
          runLensLookup(uploadedUrls[0], { mode: 'auto' });
        } else {
          setFeedback({
            type: 'success',
            text:
              skippedForLimit > 0
                ? `Uploaded ${uploadedUrls.length} photo${uploadedUrls.length === 1 ? '' : 's'} (${skippedForLimit} skipped due to ${MAX_PRODUCT_IMAGES}-photo limit).`
                : `Uploaded ${uploadedUrls.length} photo${uploadedUrls.length === 1 ? '' : 's'}.`,
          });
        }
      } else if (lastErr) {
        setFeedback({ type: 'error', text: `Image upload failed: ${lastErr}` });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload photos.',
      });
    } finally {
      setUploadingCount(0);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleVideoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !supabase) return;

    const extMatches = /\.(mp4|webm|mov)$/i.test(file.name || '');
    const mimeMatches = file.type && ALLOWED_VIDEO_MIME_TYPES.includes(file.type);
    if (!mimeMatches && !(file.type === '' && extMatches)) {
      setFeedback({ type: 'error', text: 'Only MP4, WebM, or MOV videos are supported.' });
      if (videoFileRef.current) videoFileRef.current.value = '';
      return;
    }

    if (file.size > MAX_VIDEO_FILE_BYTES) {
      setFeedback({ type: 'error', text: 'Timepiece video must be 50 MB or smaller.' });
      if (videoFileRef.current) videoFileRef.current.value = '';
      return;
    }

    const initialVideoUrl = latestVideoUrlRef.current;
    setUploadingVideo(true);
    try {
      const slug = slugifyProductName(form.name || form.sku || 'watch') || 'watch';
      const ext = getVideoExt(file.type, file.name);
      const contentType = file.type || (ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4');
      const path = `catalog/${slug}-${Date.now()}.${ext}`;

      const { error: uploadErr } = await withNetworkGuard(
        supabase.storage.from('product-videos').upload(path, file, {
          contentType,
          upsert: false,
        }),
        60000
      );
      if (uploadErr) {
        setFeedback({ type: 'error', text: `Video upload failed: ${uploadErr.message}` });
        return;
      }

      const { data: pub } = supabase.storage.from('product-videos').getPublicUrl(path);
      if (pub?.publicUrl && latestVideoUrlRef.current === initialVideoUrl) {
        updateField('videoUrl', pub.publicUrl);
        setFeedback({ type: 'success', text: 'Timepiece video uploaded.' });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload video.',
      });
    } finally {
      setUploadingVideo(false);
      if (videoFileRef.current) videoFileRef.current.value = '';
    }
  };

  const syncProductImagesTable = async (productId, productName, urls) => {
    const { error: delErr } = await supabase
      .from('product_images')
      .delete()
      .eq('product_id', productId);
    if (delErr) {
      throw new Error(`Could not refresh product gallery: ${delErr.message}`);
    }
    if (urls.length > 0) {
      const { error: insErr } = await supabase.from('product_images').insert(
        urls.map((url, idx) => ({
          product_id: productId,
          image_url: url,
          alt_text: `${productName} — view ${idx + 1}`,
          display_order: idx,
          is_primary: idx === 0,
        }))
      );
      if (insErr) {
        throw new Error(`Could not save gallery photos: ${insErr.message}`);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!supabase || saving) return;

    // Auto-include any URL typed in the URL input box before saving
    const pendingUrl = urlInput.trim();
    const combinedUrls =
      pendingUrl && !imageUrls.includes(pendingUrl)
        ? [...imageUrls, pendingUrl]
        : imageUrls;

    const validated = validateProductInput({
      ...form,
      imageUrls: combinedUrls,
    });
    if (!validated.ok) {
      setFeedback({ type: 'error', text: validated.error });
      return;
    }

    const d = validated.data;
    setSaving(true);
    try {
      if (isEditing) {
        const { error: updateErr } = await withNetworkGuard(
          supabase
            .from('products')
            .update({
              name: d.name,
              brand: d.brand,
              sku: d.sku,
              category_id: form.categoryId || null,
              selling_price: d.sellingPrice,
              original_price: d.originalPrice,
              short_description: d.shortDescription || null,
              full_description: d.fullDescription || null,
              main_image_url: d.mainImageUrl,
              video_url: d.videoUrl,
              status: d.status,
            })
            .eq('id', form.id),
          15000
        );
        if (updateErr) {
          setFeedback({ type: 'error', text: updateErr.message });
          return;
        }

        await syncProductImagesTable(form.id, d.name, d.imageUrls);

        const { error: invRpcErr } = await withNetworkGuard(
          supabase.rpc('admin_adjust_inventory', {
            p_product_id: form.id,
            p_new_quantity: d.stockQuantity,
            p_low_stock_threshold: d.lowStockThreshold,
            p_notes: 'Updated via Admin product editor',
          }),
          15000
        );
        if (invRpcErr) {
          await supabase.from('inventory').upsert(
            {
              product_id: form.id,
              sku: d.sku,
              available_quantity: d.stockQuantity,
              low_stock_threshold: d.lowStockThreshold,
            },
            { onConflict: 'product_id' }
          );
        }

        let discordNote = '';
        if (form.postToDiscord) {
          const discordRes = await dispatchDiscordProductWebhook(form.id);
          if (discordRes.sent) {
            discordNote = ` Discord embed sent to ${discordRes.categoryName}.`;
          } else if (discordRes.error) {
            discordNote = ` (Discord failed: ${discordRes.error})`;
          }
        }

        setFeedback({
          type: 'success',
          text: `${d.name} updated with ${d.imageUrls.length} photo${d.imageUrls.length === 1 ? '' : 's'}.${discordNote}`,
        });
        onSaved();
        return;
      }

      // Create new product
      const baseSlug = slugifyProductName(d.name) || 'timepiece';
      const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

      const { data: created, error: insertErr } = await withNetworkGuard(
        supabase
          .from('products')
          .insert({
            name: d.name,
            slug: uniqueSlug,
            sku: d.sku,
            brand: d.brand,
            category_id: form.categoryId || null,
            selling_price: d.sellingPrice,
            original_price: d.originalPrice,
            short_description: d.shortDescription || null,
            full_description: d.fullDescription || null,
            main_image_url: d.mainImageUrl,
            video_url: d.videoUrl,
            status: d.status,
            is_new_arrival: true,
          })
          .select('id')
          .single(),
        15000
      );

      if (insertErr || !created?.id) {
        setFeedback({
          type: 'error',
          text: insertErr?.message || 'Could not create product.',
        });
        return;
      }

      const productId = created.id;

      await supabase.from('inventory').insert({
        product_id: productId,
        sku: d.sku,
        available_quantity: d.stockQuantity,
        low_stock_threshold: d.lowStockThreshold,
      });

      await syncProductImagesTable(productId, d.name, d.imageUrls);

      if (d.specs.length > 0) {
        await supabase.from('product_specifications').insert(
          d.specs.map((spec, idx) => {
            const colonIdx = spec.indexOf(':');
            const specKey = colonIdx > 0 ? spec.slice(0, colonIdx).trim() : `Detail ${idx + 1}`;
            const specVal = colonIdx > 0 ? spec.slice(colonIdx + 1).trim() : spec;
            return {
              product_id: productId,
              spec_group: 'Specifications',
              spec_key: specKey,
              spec_value: specVal,
              display_order: idx,
            };
          })
        );
      }

      let discordNote = '';
      if (form.postToDiscord && d.status === 'active') {
        const discordRes = await dispatchDiscordProductWebhook(productId);
        if (discordRes.sent) {
          discordNote = ` Discord embed posted to ${discordRes.categoryName}.`;
        } else if (discordRes.skipped && discordRes.reason) {
          discordNote = ` (${discordRes.reason})`;
        } else if (discordRes.error) {
          discordNote = ` (Discord webhook error: ${discordRes.error})`;
        }
      }

      setFeedback({
        type: 'success',
        text: `${d.name} added to catalog with ${d.imageUrls.length} photo${d.imageUrls.length === 1 ? '' : 's'}.${discordNote}`,
      });
      onSaved();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save product.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="adm-panel adm-product-editor" onSubmit={handleSubmit}>
      <div className="adm-panel-head">
        <h2>{isEditing ? `Edit timepiece · ${initialDraft.name}` : 'Add new timepiece'}</h2>
        <button type="button" className="adm-secondary-btn" onClick={onCancel}>
          <X size={16} strokeWidth={1.5} />
          <span>Cancel</span>
        </button>
      </div>

      <div className="adm-product-form-grid">
        <label className="adm-field">
          <span>Watch name</span>
          <input
            type="text"
            required
            maxLength={120}
            placeholder="Sovereign Rose Skeleton"
            value={form.name}
            onChange={(e) => updateField('name', e.target.value)}
          />
        </label>

        <label className="adm-field">
          <span>Brand</span>
          <input
            type="text"
            maxLength={60}
            placeholder="Luxe Store"
            value={form.brand}
            onChange={(e) => updateField('brand', e.target.value)}
          />
        </label>

        <label className="adm-field">
          <span>SKU</span>
          <input
            type="text"
            required
            maxLength={40}
            placeholder="LS-SOV-101"
            value={form.sku}
            onChange={(e) => updateField('sku', e.target.value.toUpperCase())}
          />
        </label>

        <label className="adm-field">
          <span>Category</span>
          <select
            value={form.categoryId}
            onChange={(e) => updateField('categoryId', e.target.value)}
          >
            <option value="">Uncategorized</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </label>

        <label className="adm-field">
          <span>Selling price (₹ INR)</span>
          <input
            ref={priceInputRef}
            type="number"
            required
            min={1}
            step="any"
            placeholder="18900"
            value={form.sellingPrice}
            onChange={(e) => updateField('sellingPrice', e.target.value)}
          />
        </label>

        <label className="adm-field">
          <span>Original MRP (₹, optional)</span>
          <input
            type="number"
            min={1}
            step="any"
            placeholder="24500"
            value={form.originalPrice}
            onChange={(e) => updateField('originalPrice', e.target.value)}
          />
        </label>

        <label className="adm-field">
          <span>Stock quantity</span>
          <input
            type="number"
            required
            min={0}
            max={100000}
            value={form.stockQuantity}
            onChange={(e) => updateField('stockQuantity', e.target.value)}
          />
        </label>

        <label className="adm-field">
          <span>Low-stock alert at</span>
          <input
            type="number"
            min={0}
            max={10000}
            value={form.lowStockThreshold}
            onChange={(e) => updateField('lowStockThreshold', e.target.value)}
          />
        </label>

        <label className="adm-field">
          <span>Storefront visibility</span>
          <select value={form.status} onChange={(e) => updateField('status', e.target.value)}>
            <option value="active">Active (visible on store)</option>
            <option value="inactive">Draft / Hidden</option>
          </select>
        </label>

        <label className="adm-field">
          <span>Edition / short subtitle</span>
          <input
            type="text"
            maxLength={260}
            placeholder="41mm Brushed Steel Mechanical Chronograph"
            value={form.shortDescription}
            onChange={(e) => updateField('shortDescription', e.target.value)}
          />
        </label>

        {/* MULTI-PHOTO GALLERY MANAGER */}
        <div className="adm-field adm-full-span">
          <span>
            Product photos ({imageUrls.length} / {MAX_PRODUCT_IMAGES}) — first photo is the main cover
          </span>

          <div className="adm-gallery-controls">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              className="adm-hidden-file"
              onChange={handleImageUpload}
            />
            <button
              type="button"
              className="adm-secondary-btn"
              disabled={uploadingImage || remainingSlots <= 0}
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={15} strokeWidth={1.5} />
              <span>
                {uploadingImage
                  ? `Uploading ${uploadingCount} photo${uploadingCount === 1 ? '' : 's'}...`
                  : remainingSlots <= 0
                  ? 'Max photos reached'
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
                    handleAddImageUrl();
                  }
                }}
              />
              <button
                type="button"
                className="adm-secondary-btn"
                disabled={!urlInput.trim() || remainingSlots <= 0}
                onClick={handleAddImageUrl}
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
                    <img src={url} alt={`${form.name || 'Watch'} view ${idx + 1}`} />
                    {idx === 0 && <span className="adm-cover-tag">Cover</span>}
                    <button
                      type="button"
                      className="adm-tile-remove"
                      aria-label={`Remove photo ${idx + 1}`}
                      onClick={() => handleRemovePhoto(idx)}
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
                      onClick={() => handleMovePhoto(idx, -1)}
                    >
                      <ChevronLeft size={14} strokeWidth={1.5} />
                    </button>
                    {idx > 0 ? (
                      <button
                        type="button"
                        className="adm-mini-btn adm-mini-cover"
                        onClick={() => handleSetPrimary(idx)}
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
                      onClick={() => handleMovePhoto(idx, 1)}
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
              <span>Upload photos of the watch — AI &amp; Google Lens will identify it and auto-fill details so you only enter the price.</span>
            </div>
          )}

          {/* AI + GOOGLE LENS AUTO-FILL PANEL */}
          <div className="adm-lens-bar">
            <div className="adm-lens-actions">
              <button
                type="button"
                className="adm-secondary-btn adm-lens-btn"
                disabled={!effectiveLensUrl || identifyingImage || uploadingImage}
                onClick={handleManualLensClick}
              >
                <Sparkles size={15} strokeWidth={1.6} />
                <span>
                  {identifyingImage
                    ? 'Checking Google Lens & AI...'
                    : 'Auto-fill from image (AI & Lens)'}
                </span>
              </button>

              {manualLensUrl && (
                <a
                  href={manualLensUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="adm-secondary-btn"
                >
                  <ExternalLink size={14} strokeWidth={1.6} />
                  <span>Open in Google Lens</span>
                </a>
              )}

              <label className="adm-lens-toggle">
                <input
                  type="checkbox"
                  checked={autoLensOnUpload}
                  onChange={(e) => setAutoLensOnUpload(e.target.checked)}
                />
                <span>Auto-identify on first photo upload</span>
              </label>
            </div>

            {lensStatus && (
              <div
                className={`adm-lens-status adm-lens-status-${lensStatus.type}`}
                role={lensStatus.type === 'error' ? 'alert' : 'status'}
              >
                {lensStatus.text}
              </div>
            )}

            {lensInfo && (
              <div className="adm-lens-results">
                <div className="adm-lens-meta">
                  <span>
                    Matched via <strong>{lensInfo.provider}</strong> ({lensInfo.confidence} confidence)
                  </span>
                </div>
                {lensInfo.matches.length > 0 && (
                  <ul className="adm-lens-match-list">
                    {lensInfo.matches.map((match, idx) => (
                      <li key={`${match.title}-${idx}`}>
                        {match.link ? (
                          <a href={match.link} target="_blank" rel="noopener noreferrer">
                            {match.title}
                          </a>
                        ) : (
                          <span>{match.title}</span>
                        )}
                        {match.source && <small> · {match.source}</small>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        {/* TIMEPIECE VIDEO (OPTIONAL) */}
        <div className="adm-field adm-full-span">
          <span>Product video (optional · MP4, WebM, MOV up to 50 MB)</span>

          <div className="adm-gallery-controls">
            <input
              ref={videoFileRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className="adm-hidden-file"
              onChange={handleVideoUpload}
            />
            <button
              type="button"
              className="adm-secondary-btn"
              disabled={uploadingVideo}
              onClick={() => videoFileRef.current?.click()}
            >
              <Video size={15} strokeWidth={1.5} />
              <span>{uploadingVideo ? 'Uploading video...' : form.videoUrl ? 'Replace video' : 'Upload video'}</span>
            </button>

            <div className="adm-url-add-group">
              <input
                type="url"
                maxLength={500}
                placeholder="Or paste https:// MP4/WebM video URL..."
                value={form.videoUrl || ''}
                disabled={uploadingVideo}
                onChange={(e) => updateField('videoUrl', e.target.value)}
              />
              {form.videoUrl && (
                <button
                  type="button"
                  className="adm-secondary-btn adm-danger-ghost"
                  disabled={uploadingVideo}
                  onClick={() => updateField('videoUrl', '')}
                >
                  <X size={15} strokeWidth={1.5} />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>

          {form.videoUrl ? (
            <div className="adm-video-preview-card">
              <video
                src={form.videoUrl}
                controls
                muted
                playsInline
                preload="metadata"
                className="adm-video-player"
              />
            </div>
          ) : (
            <div className="adm-gallery-empty">
              <Video size={18} strokeWidth={1.5} />
              <span>Upload a wrist-roll or movement clip to showcase this timepiece in motion.</span>
            </div>
          )}
        </div>

        <label className="adm-field adm-full-span">
          <span>Full description</span>
          <textarea
            rows={7}
            maxLength={4000}
            placeholder="Hand-finished case framing an open-worked automatic calibre..."
            value={form.fullDescription}
            onChange={(e) => updateField('fullDescription', e.target.value)}
          />
        </label>

        {!isEditing && (
          <label className="adm-field adm-full-span">
            <span>Key specifications (one per line)</span>
            <textarea
              rows={8}
              placeholder={'Movement: Calibre LS-901 Automatic\nCrystal: Anti-reflective Sapphire\nWater Resistance: 100m'}
              value={form.specsText}
              onChange={(e) => updateField('specsText', e.target.value)}
            />
          </label>
        )}

        <div className="adm-field adm-full-span">
          <div className="adm-discord-post-bar">
            <label className="adm-discord-toggle">
              <input
                type="checkbox"
                checked={Boolean(form.postToDiscord)}
                onChange={(e) => updateField('postToDiscord', e.target.checked)}
              />
              <span>Post item embed to category Discord webhook when saved</span>
            </label>
            <span className="adm-hint">
              {(() => {
                const selectedCat = categories.find((c) => c.id === form.categoryId);
                const hook = (discordWebhooks || []).find((w) => w.category_id === form.categoryId);
                if (!selectedCat) return 'Select a category to route to its Discord webhook.';
                if (hook?.is_enabled && hook?.webhook_url) {
                  return `Ready: ${selectedCat.name} webhook is connected.`;
                }
                if (hook?.webhook_url) {
                  return `${selectedCat.name} webhook is currently paused in Store & Webhooks.`;
                }
                return `No Discord webhook set for ${selectedCat.name} yet (configure in Store & Webhooks).`;
              })()}
            </span>
          </div>
        </div>
      </div>

      <div className="adm-inline-actions">
        <button type="submit" className="adm-primary-btn" disabled={saving || uploadingAny || identifyingImage}>
          <Check size={16} strokeWidth={1.5} />
          <span>{saving ? 'Saving...' : isEditing ? 'Save timepiece changes' : 'Create timepiece'}</span>
        </button>
      </div>
    </form>
  );
}

const TX_LABELS = {
  restock: 'Restock',
  manual_adjustment: 'Manual edit',
  adjustment: 'Manual edit',
  order_reservation: 'Order hold',
  order_release: 'Order released',
  sale: 'Order sold',
  initial: 'Initial stock',
};

function formatCatalogTimeAgo(iso) {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function ProductCatalogCard({
  product,
  engagement,
  transactions = [],
  discordWebhook,
  onEdit,
  onUpdated,
  setFeedback,
}) {
  const inv = getNormalizedInventory(product);
  const photos = extractOrderedProductImages(product);
  const [qty, setQty] = useState(String(inv.availableQuantity));
  const [threshold, setThreshold] = useState(String(inv.lowStockThreshold));
  const [notes, setNotes] = useState('');
  const [savingStock, setSavingStock] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busyAction, setBusyAction] = useState('');

  const stockStatus = inv.stockStatus;
  const stockValue = inv.availableQuantity * (Number(product.selling_price) || 0);
  const discountPct = getDiscountPercent(product.selling_price, product.original_price);
  const hasUnsavedStock =
    String(qty) !== String(inv.availableQuantity) ||
    String(threshold) !== String(inv.lowStockThreshold);
  const lastUpdatedIso = inv.updatedAt || product.updated_at || product.created_at;

  const stepQty = (delta) => {
    const current = Math.max(0, Math.min(100000, Number.parseInt(qty, 10) || 0));
    setQty(String(Math.max(0, Math.min(100000, current + delta))));
  };

  const handleAdjustStock = async (e) => {
    e.preventDefault();
    if (!supabase) return;
    const validated = validateInventoryAdjustment({ quantity: qty, threshold, notes });
    if (!validated.ok) {
      setFeedback({ type: 'error', text: validated.error });
      return;
    }

    setSavingStock(true);
    try {
      const { error } = await withNetworkGuard(
        supabase.rpc('admin_adjust_inventory', {
          p_product_id: product.id,
          p_new_quantity: validated.quantity,
          p_low_stock_threshold: validated.threshold,
          p_notes: validated.notes,
        }),
        15000
      );
      if (error) {
        const { error: fallbackErr } = await supabase.from('inventory').upsert(
          {
            product_id: product.id,
            sku: product.sku,
            available_quantity: validated.quantity,
            low_stock_threshold: validated.threshold ?? 3,
          },
          { onConflict: 'product_id' }
        );
        if (fallbackErr) {
          setFeedback({ type: 'error', text: error.message });
          return;
        }
      }
      setNotes('');
      setFeedback({
        type: 'success',
        text: `Stock for ${product.name} updated to ${validated.quantity}.`,
      });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Stock adjustment failed.',
      });
    } finally {
      setSavingStock(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!supabase) return;
    const nextStatus = product.status === 'active' ? 'inactive' : 'active';
    setBusyAction('status');
    try {
      const { error } = await withNetworkGuard(
        supabase.from('products').update({ status: nextStatus }).eq('id', product.id),
        15000
      );
      if (error) {
        setFeedback({ type: 'error', text: error.message });
        return;
      }
      setFeedback({ type: 'success', text: `${product.name} marked ${nextStatus}.` });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update status.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const handlePostToDiscord = async () => {
    if (!supabase || busyAction) return;
    setBusyAction('discord');
    try {
      const res = await dispatchDiscordProductWebhook(product.id);
      if (res.sent) {
        setFeedback({
          type: 'success',
          text: `${product.name} embed posted to Discord (${res.categoryName}).`,
        });
      } else if (res.skipped) {
        setFeedback({
          type: 'error',
          text: res.reason || 'Configure an active Discord webhook for this category in Store & Webhooks.',
        });
      } else {
        setFeedback({
          type: 'error',
          text: res.error || 'Could not post embed to Discord.',
        });
      }
    } finally {
      setBusyAction('');
    }
  };

  const handleDelete = async () => {
    if (!supabase) return;
    setBusyAction('delete');
    try {
      const { error } = await withNetworkGuard(
        supabase.from('products').delete().eq('id', product.id),
        15000
      );
      if (error) {
        setFeedback({
          type: 'error',
          text: `Could not delete ${product.name}: ${error.message}`,
        });
        return;
      }
      setFeedback({ type: 'success', text: `${product.name} removed from catalog.` });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    } finally {
      setBusyAction('');
      setConfirmDelete(false);
    }
  };

  return (
    <article className="adm-list-card">
      <div className="adm-list-card-top">
        <div className="adm-prod-card-head">
          <div className="adm-prod-thumb">
            {photos[0] ? (
              <img src={photos[0]} alt={product.name} />
            ) : (
              <ImageIcon size={18} strokeWidth={1.5} />
            )}
          </div>
          <div>
            <div className="adm-row-title adm-person-title">
              <span>{product.name}</span>
              {discountPct > 0 && (
                <span className="adm-pill adm-pill-confirmed">{discountPct}% off</span>
              )}
              {product.is_featured && <span className="adm-pill">Featured</span>}
              {product.is_best_seller && <span className="adm-pill">Best seller</span>}
              {product.is_new_arrival && <span className="adm-pill">New arrival</span>}
            </div>
            <div className="adm-row-meta">
              SKU {product.sku} · {formatInr(product.selling_price)}
              {product.original_price && Number(product.original_price) > Number(product.selling_price)
                ? ` (MRP ${formatInr(product.original_price)})`
                : ''}{' '}
              · {product.brand || 'Luxe Store'} · {product.categories?.name || 'Uncategorized'}
              {lastUpdatedIso ? ` · Updated ${formatCatalogTimeAgo(lastUpdatedIso)}` : ''}
            </div>
            <div className="adm-pill-row">
              <span className={`adm-pill adm-pill-${stockStatus}`}>
                {stockStatus === 'out_of_stock'
                  ? 'Out of stock (0)'
                  : `${stockStatus.replace(/_/g, ' ')} (${inv.availableQuantity})`}
              </span>
              {inv.reservedQuantity > 0 && (
                <span className="adm-pill adm-pill-pending">
                  Reserved ({inv.reservedQuantity})
                </span>
              )}
              <span className="adm-pill">Stock value {formatInr(stockValue)}</span>
              <span className="adm-pill">Low at ≤ {inv.lowStockThreshold}</span>
              <span className={`adm-pill adm-pill-${product.status || 'active'}`}>
                {product.status || 'active'}
              </span>
              <span className="adm-pill">
                {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
              </span>
              {product.video_url && (
                <span className="adm-pill adm-pill-with-icon">
                  <Video size={12} strokeWidth={1.6} />
                  <span>Video</span>
                </span>
              )}
              {(engagement?.views > 0 || engagement?.bagAdds > 0) && (
                <span className="adm-pill adm-pill-with-icon">
                  <Eye size={12} strokeWidth={1.5} />
                  <span>
                    {engagement.views} {engagement.views === 1 ? 'view' : 'views'}
                    {engagement.bagAdds > 0 ? ` · ${engagement.bagAdds} in bag` : ''}
                  </span>
                </span>
              )}
              {Number(product.total_sold || 0) > 0 && (
                <span className="adm-pill">{product.total_sold} sold</span>
              )}
            </div>
          </div>
        </div>

        <div className="adm-card-actions">
          <button type="button" className="adm-secondary-btn" onClick={() => onEdit(product)}>
            <Edit3 size={15} strokeWidth={1.5} />
            <span>Edit</span>
          </button>
          <a
            href={`/product/${encodeURIComponent(product.slug || product.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="adm-secondary-btn"
          >
            <ExternalLink size={14} strokeWidth={1.5} />
            <span>Live</span>
          </a>
          <button
            type="button"
            className="adm-secondary-btn"
            disabled={busyAction === 'discord'}
            onClick={handlePostToDiscord}
          >
            <Send size={14} strokeWidth={1.5} />
            <span>{busyAction === 'discord' ? 'Sending...' : 'Discord'}</span>
          </button>
          <button
            type="button"
            className="adm-secondary-btn"
            disabled={busyAction === 'status'}
            onClick={handleToggleStatus}
          >
            {product.status === 'active' ? 'Hide' : 'Publish'}
          </button>
          <button
            type="button"
            className="adm-secondary-btn"
            onClick={() => setDetailsOpen((prev) => !prev)}
          >
            {detailsOpen ? <ChevronUp size={14} strokeWidth={1.6} /> : <ChevronDown size={14} strokeWidth={1.6} />}
            <span>{detailsOpen ? 'Hide log' : `Details${transactions.length > 0 ? ` (${transactions.length})` : ''}`}</span>
          </button>
          {confirmDelete ? (
            <div className="adm-confirm-inline">
              <button
                type="button"
                className="adm-primary-btn"
                disabled={busyAction === 'delete'}
                onClick={handleDelete}
              >
                {busyAction === 'delete' ? 'Deleting...' : 'Confirm'}
              </button>
              <button
                type="button"
                className="adm-secondary-btn"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="adm-secondary-btn adm-danger-ghost"
              aria-label={`Delete ${product.name}`}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={15} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      <form className="adm-stock-form adm-stock-form-detailed" onSubmit={handleAdjustStock}>
        <div className="adm-field">
          <span>Available qty</span>
          <div className="adm-qty-inline">
            <button
              type="button"
              className="adm-mini-btn"
              aria-label={`Decrease ${product.name} quantity`}
              onClick={() => stepQty(-1)}
            >
              <Minus size={13} strokeWidth={1.8} />
            </button>
            <input
              type="number"
              min={0}
              max={100000}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
            <button
              type="button"
              className="adm-mini-btn"
              aria-label={`Increase ${product.name} quantity`}
              onClick={() => stepQty(1)}
            >
              <Plus size={13} strokeWidth={1.8} />
            </button>
          </div>
        </div>
        <label className="adm-field">
          <span>Low threshold</span>
          <input
            type="number"
            min={0}
            max={10000}
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </label>
        <label className="adm-field adm-stock-notes">
          <span>Stock adjustment note</span>
          <input
            type="text"
            placeholder="Restock, supplier batch, or physical count..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className={`adm-primary-btn ${hasUnsavedStock ? 'adm-btn-pulse' : ''}`}
          disabled={savingStock}
        >
          {savingStock ? 'Saving...' : hasUnsavedStock ? 'Save changes' : 'Save stock'}
        </button>
      </form>

      {detailsOpen && (
        <div className="adm-prod-details-drawer">
          <div className="adm-prod-details-grid">
            <div className="adm-prod-detail-block">
              <span className="adm-insight-label">Catalog &amp; Merchandising Summary</span>
              <p className="adm-prod-desc-preview">
                {product.short_description || 'No short highlight set.'}
              </p>
              {product.full_description && (
                <p className="adm-prod-desc-full">
                  {product.full_description.slice(0, 320)}
                  {product.full_description.length > 320 ? '…' : ''}
                </p>
              )}
              <div className="adm-chip-cloud">
                <span className="adm-pill">Slug: {product.slug || '—'}</span>
                <span className="adm-pill">
                  Added {product.created_at ? new Date(product.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—'}
                </span>
                <span className="adm-pill">
                  Discord:{' '}
                  {discordWebhook?.is_enabled && discordWebhook?.webhook_url
                    ? 'Connected'
                    : discordWebhook?.webhook_url
                      ? 'Paused'
                      : 'Not configured'}
                </span>
              </div>

              {photos.length > 0 && (
                <div className="adm-mini-gallery-strip" aria-label="Uploaded product photos">
                  {photos.map((url, idx) => (
                    <a
                      key={`${url}-${idx}`}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="adm-mini-gallery-thumb"
                      title={`Open photo ${idx + 1}`}
                    >
                      <img src={url} alt="" loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
            </div>

            <div className="adm-prod-detail-block">
              <span className="adm-insight-label">
                <History size={12} strokeWidth={1.6} /> Recent Stock Movements ({transactions.length})
              </span>
              {transactions.length > 0 ? (
                <div className="adm-tx-list">
                  {transactions.slice(0, 8).map((tx) => {
                    const delta = Number(tx.quantity_change || 0);
                    return (
                      <div key={tx.id} className="adm-tx-row">
                        <div>
                          <strong>
                            {delta > 0 ? `+${delta}` : delta} units ({tx.previous_quantity ?? '?'} →{' '}
                            {tx.new_quantity ?? '?'})
                          </strong>
                          <small>
                            {TX_LABELS[tx.transaction_type] || tx.transaction_type || 'Adjustment'}
                            {tx.notes ? ` · ${tx.notes}` : ''}
                          </small>
                        </div>
                        <span className="adm-tabular">{formatCatalogTimeAgo(tx.created_at)}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="adm-muted-note">
                  No stock movement history recorded yet. Any stock update or order reservation will appear here.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export function AdminCatalogManager({
  products,
  categories,
  discordWebhooks = [],
  productViews = [],
  inventoryTransactions = [],
  initialFilter = 'all',
  autoOpenCreate = false,
  onUpdated,
  setFeedback,
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(initialFilter);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [editorDraft, setEditorDraft] = useState(() =>
    autoOpenCreate ? createEmptyDraft(categories) : null
  );

  const catalogStats = useMemo(
    () => summarizeAdminCatalog(products, productViews, inventoryTransactions),
    [products, productViews, inventoryTransactions]
  );

  const webhookByCatId = useMemo(() => {
    const map = new Map();
    for (const w of discordWebhooks || []) {
      if (w?.category_id) map.set(w.category_id, w);
    }
    return map;
  }, [discordWebhooks]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((prod) => {
      const inv = getNormalizedInventory(prod);
      const photoCount = extractOrderedProductImages(prod).length;

      if (filter === 'active' && prod.status !== 'active') return false;
      if (filter === 'inactive' && prod.status !== 'inactive') return false;
      if (
        filter === 'low_stock' &&
        inv.stockStatus !== 'low_stock' &&
        inv.stockStatus !== 'out_of_stock' &&
        inv.availableQuantity > inv.lowStockThreshold
      ) {
        return false;
      }
      if (filter === 'out_of_stock' && inv.availableQuantity > 0 && inv.stockStatus !== 'out_of_stock') {
        return false;
      }
      if (filter === 'missing_media' && photoCount >= 2 && prod.video_url) {
        return false;
      }

      if (categoryFilter !== 'all' && prod.category_id !== categoryFilter) {
        return false;
      }
      if (brandFilter !== 'all' && (prod.brand || '') !== brandFilter) {
        return false;
      }

      if (!q) return true;
      const hay = `${prod.name || ''} ${prod.sku || ''} ${prod.brand || ''} ${
        prod.categories?.name || ''
      }`.toLowerCase();
      return hay.includes(q);
    });

    return [...list].sort((a, b) => {
      const invA = getNormalizedInventory(a);
      const invB = getNormalizedInventory(b);
      const valA = invA.availableQuantity * (Number(a.selling_price) || 0);
      const valB = invB.availableQuantity * (Number(b.selling_price) || 0);
      const viewsA = catalogStats.engagementByProductId.get(a.id)?.views || 0;
      const viewsB = catalogStats.engagementByProductId.get(b.id)?.views || 0;

      if (sortBy === 'stock_asc') {
        return invA.availableQuantity - invB.availableQuantity;
      }
      if (sortBy === 'value_desc') {
        return valB - valA;
      }
      if (sortBy === 'price_desc') {
        return (Number(b.selling_price) || 0) - (Number(a.selling_price) || 0);
      }
      if (sortBy === 'price_asc') {
        return (Number(a.selling_price) || 0) - (Number(b.selling_price) || 0);
      }
      if (sortBy === 'views_desc') {
        return viewsB - viewsA;
      }
      if (sortBy === 'updated_desc') {
        const tA = invA.updatedAt || a.updated_at || a.created_at || '';
        const tB = invB.updatedAt || b.updated_at || b.created_at || '';
        return tB > tA ? 1 : -1;
      }
      return (b.created_at || '') > (a.created_at || '') ? 1 : -1;
    });
  }, [products, search, filter, categoryFilter, brandFilter, sortBy, catalogStats.engagementByProductId]);

  const handleExportInventoryCsv = () => {
    if (filteredProducts.length === 0) {
      setFeedback({ type: 'error', text: 'No products to export in current view.' });
      return;
    }
    const csv = buildInventoryCsv(filteredProducts, productViews);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `luxe-store-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setFeedback({
      type: 'success',
      text: `Exported inventory CSV for ${filteredProducts.length} items.`,
    });
  };

  const handleOpenEdit = (prod) => {
    const inv = getNormalizedInventory(prod);
    setEditorDraft({
      id: prod.id,
      name: prod.name || '',
      brand: prod.brand || 'Luxe Store',
      sku: prod.sku || '',
      categoryId: prod.category_id || '',
      sellingPrice: String(prod.selling_price ?? ''),
      originalPrice: prod.original_price != null ? String(prod.original_price) : '',
      stockQuantity: String(inv.availableQuantity),
      lowStockThreshold: String(inv.lowStockThreshold),
      shortDescription: prod.short_description || '',
      fullDescription: prod.full_description || '',
      imageUrls: extractOrderedProductImages(prod),
      videoUrl: prod.video_url || '',
      status: prod.status || 'active',
      specsText: '',
      postToDiscord: false,
    });
  };

  const { kpis } = catalogStats;

  return (
    <section className="adm-section" aria-label="Products and Inventory">
      {/* Catalog & Inventory KPI Strip */}
      <div className="adm-kpi-grid">
        <article className="adm-kpi-card">
          <span>Catalog products</span>
          <strong>{kpis.totalProducts}</strong>
          <small>
            {kpis.activeProducts} active · {kpis.draftProducts} drafts
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Stock units &amp; value</span>
          <strong>{kpis.totalUnitsAvailable} units</strong>
          <small>
            {formatInr(kpis.totalInventoryValue)} value
            {kpis.totalUnitsReserved > 0 ? ` · ${kpis.totalUnitsReserved} reserved` : ''}
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Stock health</span>
          <strong>{kpis.lowStockCount + kpis.outOfStockCount} alerts</strong>
          <small>
            {kpis.outOfStockCount} out of stock · {kpis.lowStockCount} low stock
          </small>
        </article>
        <article className="adm-kpi-card">
          <span>Media coverage</span>
          <strong>{kpis.avgPhotosPerProduct} avg photos</strong>
          <small>
            {kpis.withVideoCount} with video · {kpis.missingMediaCount} need media
          </small>
        </article>
      </div>

      {/* Category Breakdown Strip */}
      {catalogStats.categories.length > 0 && (
        <div className="adm-cat-strip" aria-label="Inventory by category">
          <button
            type="button"
            className={`adm-cat-chip ${categoryFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => setCategoryFilter('all')}
          >
            All categories ({kpis.totalProducts} · {kpis.totalUnitsAvailable} units)
          </button>
          {catalogStats.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`adm-cat-chip ${categoryFilter === cat.id ? 'is-active' : ''}`}
              onClick={() => setCategoryFilter((prev) => (prev === cat.id ? 'all' : cat.id))}
            >
              {cat.name} · {cat.count} ({cat.totalUnits} qty · {formatInr(cat.value)})
            </button>
          ))}
        </div>
      )}

      <div className="adm-toolbar">
        <div className="adm-search-wrap">
          <Search size={15} strokeWidth={1.5} />
          <input
            type="search"
            className="adm-search"
            placeholder="Search timepiece, SKU, brand, or category..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="adm-select"
          aria-label="Filter by brand"
          value={brandFilter}
          onChange={(e) => setBrandFilter(e.target.value)}
        >
          <option value="all">All brands ({catalogStats.brands.length})</option>
          {catalogStats.brands.map((brand) => (
            <option key={brand} value={brand}>
              {brand}
            </option>
          ))}
        </select>

        <select
          className="adm-select"
          aria-label="Sort products"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
        >
          <option value="newest">Sort: Newest first</option>
          <option value="stock_asc">Sort: Lowest stock first</option>
          <option value="value_desc">Sort: Highest stock value</option>
          <option value="price_desc">Sort: Price high to low</option>
          <option value="price_asc">Sort: Price low to high</option>
          <option value="views_desc">Sort: Most viewed</option>
          <option value="updated_desc">Sort: Recently updated</option>
        </select>

        <button type="button" className="adm-secondary-btn" onClick={handleExportInventoryCsv}>
          <Download size={15} strokeWidth={1.5} />
          <span>Export CSV</span>
        </button>

        <button
          type="button"
          className="adm-primary-btn"
          onClick={() => setEditorDraft(createEmptyDraft(categories))}
        >
          <Plus size={16} strokeWidth={1.5} />
          <span>Add timepiece</span>
        </button>
      </div>

      <div className="adm-toolbar">
        <div className="adm-filter-pills" role="tablist" aria-label="Product filters">
          {[
            { id: 'all', label: `All (${products.length})` },
            { id: 'active', label: `Active (${kpis.activeProducts})` },
            { id: 'inactive', label: `Drafts (${kpis.draftProducts})` },
            { id: 'low_stock', label: `Low stock (${kpis.lowStockCount + kpis.outOfStockCount})` },
            { id: 'out_of_stock', label: `Out of stock (${kpis.outOfStockCount})` },
            { id: 'missing_media', label: `Needs media (${kpis.missingMediaCount})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={`adm-filter-pill ${filter === item.id ? 'is-active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="adm-muted-note">
          Showing {filteredProducts.length} of {products.length} products
        </span>
      </div>

      {editorDraft && (
        <ProductEditorForm
          key={editorDraft.id || 'new'}
          initialDraft={editorDraft}
          categories={categories}
          discordWebhooks={discordWebhooks}
          onCancel={() => setEditorDraft(null)}
          onSaved={() => {
            setEditorDraft(null);
            onUpdated();
          }}
          setFeedback={setFeedback}
        />
      )}

      <div className="adm-stack">
        {filteredProducts.map((prod) => {
          const inv = getNormalizedInventory(prod);
          const photoCount = extractOrderedProductImages(prod).length;
          return (
            <ProductCatalogCard
              key={`${prod.id}-${prod.status}-${prod.selling_price}-${inv.availableQuantity}-${inv.lowStockThreshold}-${photoCount}`}
              product={prod}
              engagement={catalogStats.engagementByProductId.get(prod.id)}
              transactions={catalogStats.transactionsByProductId.get(prod.id) || []}
              discordWebhook={webhookByCatId.get(prod.category_id)}
              onEdit={handleOpenEdit}
              onUpdated={onUpdated}
              setFeedback={setFeedback}
            />
          );
        })}

        {filteredProducts.length === 0 && (
          <p className="adm-empty">
            No products match this filter. Click &ldquo;Add timepiece&rdquo; to publish a watch to your live storefront.
          </p>
        )}
      </div>
    </section>
  );
}
