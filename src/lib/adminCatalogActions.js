import { supabase } from './supabase';
import {
  ALLOWED_PROOF_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_PRODUCT_IMAGES,
  MAX_PROOF_FILE_BYTES,
  MAX_VIDEO_FILE_BYTES,
  normalizeColorOptions,
  normalizeLensAutofillResult,
  sanitizePlainText,
  slugifyProductName,
  validateCategoryInput,
  validateCategoryOptionsInput,
  validateProductInput,
  withNetworkGuard,
} from './security';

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

export async function dispatchDiscordProductWebhook(productId) {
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

export async function uploadProductImagesToStorage(files = [], slugHint = 'item', remainingSlots = MAX_PRODUCT_IMAGES) {
  if (!supabase) {
    return { uploadedUrls: [], errors: ['Supabase client is not configured.'], skippedForLimit: 0 };
  }
  const list = Array.from(files || []);
  if (list.length === 0 || remainingSlots <= 0) {
    return { uploadedUrls: [], errors: [], skippedForLimit: list.length };
  }

  const toUpload = list.slice(0, remainingSlots);
  const skippedForLimit = list.length - toUpload.length;
  const validFiles = [];
  const errors = [];

  for (const file of toUpload) {
    if (!ALLOWED_PROOF_MIME_TYPES.includes(file.type)) {
      errors.push(`${file.name}: only JPEG, PNG, or WebP images are allowed.`);
      continue;
    }
    if (file.size > MAX_PROOF_FILE_BYTES) {
      errors.push(`${file.name}: image must be 5 MB or smaller.`);
      continue;
    }
    validFiles.push(file);
  }

  if (validFiles.length === 0) {
    return { uploadedUrls: [], errors, skippedForLimit };
  }

  const uploadedUrls = [];
  const slug = slugifyProductName(slugHint || 'item') || 'item';
  const batchTs = Date.now();
  const rand = Math.random().toString(36).slice(2, 6);

  for (let i = 0; i < validFiles.length; i++) {
    const file = validFiles[i];
    const path = `catalog/${slug}-${batchTs}-${rand}-${i + 1}.${getExt(file.type)}`;
    const { error: uploadErr } = await withNetworkGuard(
      supabase.storage.from('product-images').upload(path, file, {
        contentType: file.type,
        upsert: false,
      }),
      25000
    );
    if (uploadErr) {
      errors.push(`${file.name}: ${uploadErr.message}`);
      continue;
    }
    const { data: pub } = supabase.storage.from('product-images').getPublicUrl(path);
    if (pub?.publicUrl) {
      uploadedUrls.push(pub.publicUrl);
    }
  }

  return { uploadedUrls, errors, skippedForLimit };
}

export async function uploadProductVideoToStorage(file, slugHint = 'item') {
  if (!supabase || !file) {
    return { videoUrl: '', error: 'Video upload unavailable.' };
  }

  const extMatches = /\.(mp4|webm|mov)$/i.test(file.name || '');
  const mimeMatches = file.type && ALLOWED_VIDEO_MIME_TYPES.includes(file.type);
  if (!mimeMatches && !(file.type === '' && extMatches)) {
    return { videoUrl: '', error: 'Only MP4, WebM, or MOV videos are supported.' };
  }
  if (file.size > MAX_VIDEO_FILE_BYTES) {
    return { videoUrl: '', error: 'Product video must be 50 MB or smaller.' };
  }

  const slug = slugifyProductName(slugHint || 'item') || 'item';
  const ext = getVideoExt(file.type, file.name);
  const contentType =
    file.type || (ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4');
  const path = `catalog/${slug}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;

  const { error: uploadErr } = await withNetworkGuard(
    supabase.storage.from('product-videos').upload(path, file, {
      contentType,
      upsert: false,
    }),
    60000
  );
  if (uploadErr) {
    return { videoUrl: '', error: `Video upload failed: ${uploadErr.message}` };
  }

  const { data: pub } = supabase.storage.from('product-videos').getPublicUrl(path);
  return { videoUrl: pub?.publicUrl || '', error: pub?.publicUrl ? '' : 'Missing public video URL.' };
}

async function invokeEdgeWithRateRetry(body, timeoutMs = 35000, maxRetries = 2) {
  let attempt = 0;
  while (true) {
    const res = await withNetworkGuard(
      supabase.functions.invoke('lens-ai-lookup', { body }),
      timeoutMs
    );
    const status = res?.error?.context?.status;
    if (status === 429 && attempt < maxRetries) {
      attempt += 1;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      continue;
    }
    return res;
  }
}

export async function invokeLensAutofill(imageUrl, categories = [], { extraImageUrls = [] } = {}) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanUrl = String(imageUrl || '').trim();
  if (!/^https:\/\/[^\s<>]+$/i.test(cleanUrl)) {
    return {
      ok: false,
      error: 'A public https:// photo URL is required for AI & Google Lens lookup.',
    };
  }

  const cleanExtras = (Array.isArray(extraImageUrls) ? extraImageUrls : [])
    .map((u) => String(u || '').trim())
    .filter((u) => u && u !== cleanUrl && /^https:\/\/[^\s<>]+$/i.test(u))
    .slice(0, 2);

  try {
    const body =
      cleanExtras.length > 0
        ? { imageUrl: cleanUrl, extraImageUrls: cleanExtras }
        : { imageUrl: cleanUrl };

    const { data, error: fnErr } = await invokeEdgeWithRateRetry(body, 38000, 2);

    if (fnErr || !data?.ok) {
      let serverError = data?.error || '';
      if (!serverError && fnErr?.context && typeof fnErr.context.json === 'function') {
        try {
          const errJson = await fnErr.context.json();
          serverError = errJson?.error || '';
        } catch {
          // Ignore malformed error JSON
        }
      }
      return {
        ok: false,
        error: serverError || fnErr?.message || 'AI visual lookup failed.',
      };
    }

    const ai = normalizeLensAutofillResult(data, categories);
    if (!ai?.name) {
      return {
        ok: false,
        error: 'AI could not identify this item clearly.',
      };
    }
    return { ok: true, ai };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach AI Lens lookup service.',
    };
  }
}

export async function invokeLensSeparateColors(imageUrls = []) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanUrls = Array.from(
    new Set(
      (Array.isArray(imageUrls) ? imageUrls : [])
        .map((u) => String(u || '').trim())
        .filter((u) => /^https:\/\/[^\s<>]+$/i.test(u))
    )
  ).slice(0, 18);

  if (cleanUrls.length === 0) {
    return {
      ok: false,
      error: 'Upload at least 1 public https:// photo before separating colors with AI.',
    };
  }

  try {
    const { data, error: fnErr } = await invokeEdgeWithRateRetry(
      {
        action: 'separate_colors',
        imageUrls: cleanUrls,
      },
      38000,
      2
    );

    if (fnErr || !data?.ok || !Array.isArray(data.colors)) {
      let serverError = data?.error || '';
      if (!serverError && fnErr?.context && typeof fnErr.context.json === 'function') {
        try {
          const errJson = await fnErr.context.json();
          serverError = errJson?.error || '';
        } catch {
          // Ignore malformed error JSON
        }
      }
      return {
        ok: false,
        error: serverError || fnErr?.message || 'AI could not separate colors from these photos.',
      };
    }

    const colors = normalizeColorOptions(data.colors);
    return {
      ok: true,
      provider: sanitizePlainText(data.provider || 'Gemini Vision Colour AI', 60),
      hasMultipleColors: Boolean(data.has_multiple_colors) && colors.length >= 2,
      colors,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach AI color separation service.',
    };
  }
}

export async function invokeLensBackfillColorsBatch(productIds = []) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanIds = Array.from(
    new Set(
      (Array.isArray(productIds) ? productIds : [])
        .map((id) => sanitizePlainText(id, 64))
        .filter((id) => /^[0-9a-f-]{32,36}$/i.test(id))
    )
  ).slice(0, 4);

  if (cleanIds.length === 0) {
    return { ok: false, error: 'No valid product IDs supplied for AI color separation.' };
  }

  try {
    const { data, error: fnErr } = await invokeEdgeWithRateRetry(
      {
        action: 'backfill_colors_batch',
        productIds: cleanIds,
      },
      50000,
      2
    );

    if (fnErr || !data?.ok || !Array.isArray(data.results)) {
      let serverError = data?.error || '';
      if (!serverError && fnErr?.context && typeof fnErr.context.json === 'function') {
        try {
          const errJson = await fnErr.context.json();
          serverError = errJson?.error || '';
        } catch {
          // Ignore malformed error JSON
        }
      }
      return {
        ok: false,
        error: serverError || fnErr?.message || 'Batch color separation failed.',
      };
    }

    return {
      ok: true,
      results: data.results,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach AI color backfill service.',
    };
  }
}

export async function invokeLensGroupItems(imageUrls = [], categories = [], { anchors = [] } = {}) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanUrls = (Array.isArray(imageUrls) ? imageUrls : [])
    .map((u) => String(u || '').trim())
    .filter((u) => /^https:\/\/[^\s<>]+$/i.test(u));

  if (cleanUrls.length === 0) {
    return {
      ok: false,
      error: 'Upload at least 1 valid public https:// photo for Google Vision grouping.',
    };
  }

  const cleanAnchors = (Array.isArray(anchors) ? anchors : [])
    .filter((a) => a?.groupId && /^https:\/\/[^\s<>]+$/i.test(String(a?.imageUrl || '').trim()))
    .slice(0, 4)
    .map((a) => ({
      groupId: sanitizePlainText(a.groupId, 64),
      label: sanitizePlainText(a.label || 'Existing item', 80),
      imageUrl: String(a.imageUrl).trim(),
    }));

  try {
    const { data, error: fnErr } = await invokeEdgeWithRateRetry(
      {
        action: 'group_items',
        imageUrls: cleanUrls,
        anchors: cleanAnchors,
      },
      48000,
      2
    );

    if (fnErr || !data?.ok || !Array.isArray(data.groups)) {
      let serverError = data?.error || '';
      if (!serverError && fnErr?.context && typeof fnErr.context.json === 'function') {
        try {
          const errJson = await fnErr.context.json();
          serverError = errJson?.error || '';
        } catch {
          // Ignore malformed error JSON
        }
      }
      return {
        ok: false,
        error: serverError || fnErr?.message || 'Google Vision could not group these stock photos.',
      };
    }

    const groups = data.groups
      .map((g, idx) => {
        const slug = sanitizePlainText(g?.category_slug || '', 64).toLowerCase();
        const matchedCat = (categories || []).find(
          (c) => String(c?.slug || '').toLowerCase() === slug
        );
        const urls = (Array.isArray(g?.image_urls) ? g.image_urls : [])
          .map((u) => String(u || '').trim())
          .filter((u) => /^https:\/\/[^\s<>]+$/i.test(u));
        return {
          matchedGroupId: sanitizePlainText(g?.matched_group_id || '', 64),
          label: sanitizePlainText(g?.label || `Item ${idx + 1}`, 80) || `Item ${idx + 1}`,
          categoryId: matchedCat?.id || '',
          imageUrls: urls,
        };
      })
      .filter((g) => g.imageUrls.length > 0);

    if (groups.length === 0) {
      return { ok: false, error: 'Google Vision returned no item groups.' };
    }

    return {
      ok: true,
      provider: sanitizePlainText(data.provider || 'Google Vision & Gemini', 60),
      groups,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Google Vision grouping service.',
    };
  }
}

export async function syncProductImagesTable(productId, productName, urls = []) {
  if (!supabase || !productId) return;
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
}

export async function createCatalogProductRecord(draft) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }

  const validated = validateProductInput(draft);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const d = validated.data;
  const baseSlug = slugifyProductName(d.name) || 'product';
  const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

  const { data: created, error: insertErr } = await withNetworkGuard(
    supabase
      .from('products')
      .insert({
        name: d.name,
        slug: uniqueSlug,
        sku: d.sku,
        brand: d.brand,
        category_id: draft.categoryId || null,
        selling_price: d.sellingPrice,
        original_price: d.originalPrice,
        short_description: d.shortDescription || null,
        full_description: d.fullDescription || null,
        main_image_url: d.mainImageUrl,
        video_url: d.videoUrl,
        color_options: d.colorOptions,
        status: d.status,
        is_new_arrival: true,
      })
      .select('id')
      .single(),
    15000
  );

  if (insertErr || !created?.id) {
    return { ok: false, error: insertErr?.message || 'Could not create product.' };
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
  if (draft.postToDiscord && d.status === 'active') {
    const discordRes = await dispatchDiscordProductWebhook(productId);
    if (discordRes.sent) {
      discordNote = ` Discord embed posted to ${discordRes.categoryName}.`;
    } else if (discordRes.skipped && discordRes.reason) {
      discordNote = ` (${discordRes.reason})`;
    } else if (discordRes.error) {
      discordNote = ` (Discord webhook error: ${discordRes.error})`;
    }
  }

  return {
    ok: true,
    productId,
    name: d.name,
    photoCount: d.imageUrls.length,
    discordNote,
  };
}

export async function createAdminCategory(input, existingCategories = []) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }

  const validated = validateCategoryInput(input, existingCategories);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const { data, error } = await withNetworkGuard(
    supabase
      .from('categories')
      .insert(validated.data)
      .select('id, name, slug, description, display_order, is_active, variant_label, variant_options')
      .single(),
    15000
  );

  if (error || !data?.id) {
    return {
      ok: false,
      error: error?.message || 'Could not create category.',
    };
  }

  return { ok: true, category: data };
}

export async function updateAdminCategoryOptions(
  categoryId,
  { variantLabel = '', variantOptions = [] } = {}
) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanId = sanitizePlainText(categoryId, 64);
  if (!cleanId) {
    return { ok: false, error: 'Category ID is required.' };
  }
  const validated = validateCategoryOptionsInput({ variantLabel, variantOptions });

  const { data, error } = await withNetworkGuard(
    supabase
      .from('categories')
      .update(validated.data)
      .eq('id', cleanId)
      .select('id, name, slug, description, display_order, is_active, variant_label, variant_options')
      .single(),
    15000
  );

  if (error || !data?.id) {
    return {
      ok: false,
      error: error?.message || 'Could not update category selection options.',
    };
  }

  return { ok: true, category: data };
}

export async function toggleAdminCategoryActive(categoryId, nextActive) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanId = sanitizePlainText(categoryId, 64);
  if (!cleanId) {
    return { ok: false, error: 'Category ID is required.' };
  }

  const { data, error } = await withNetworkGuard(
    supabase
      .from('categories')
      .update({ is_active: Boolean(nextActive) })
      .eq('id', cleanId)
      .select('id, name, slug, description, display_order, is_active, variant_label, variant_options')
      .single(),
    15000
  );

  if (error || !data?.id) {
    return {
      ok: false,
      error: error?.message || 'Could not update category visibility.',
    };
  }

  return { ok: true, category: data };
}

export async function deleteAdminCategory(categoryId) {
  if (!supabase) {
    return { ok: false, error: 'Supabase client is not configured.' };
  }
  const cleanId = sanitizePlainText(categoryId, 64);
  if (!cleanId) {
    return { ok: false, error: 'Category ID is required.' };
  }

  const { error } = await withNetworkGuard(
    supabase.from('categories').delete().eq('id', cleanId),
    15000
  );

  if (error) {
    return {
      ok: false,
      error: error.message || 'Could not delete category.',
    };
  }

  return { ok: true };
}
