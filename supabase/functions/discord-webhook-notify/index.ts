// Hardened Supabase Edge Function: discord-webhook-notify
// - Requires authenticated admin session (JWT verified via Supabase Auth + user_roles + is_admin RPC)
// - Trusted-origin CORS allowlist (never falls back to wildcard '*') + 16 KB payload cap
// - Strict SSRF allowlist: ONLY official Discord HTTPS webhook endpoints permitted
// - Builds rich storefront Discord Embeds from authoritative DB rows & dispatches per category webhook

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://luxestore.rz.pe',
  'https://youixtxcfluaskmylqmp.supabase.co',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];
const MAX_REQUEST_BYTES = 16384;
const DISCORD_TIMEOUT_MS = 22000;
const MAX_DISCORD_VIDEO_UPLOAD_BYTES = Math.floor(9.5 * 1024 * 1024);
const STOREFRONT_BASE_URL = 'https://luxestore.rz.pe';
const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'ptb.discord.com',
  'canary.discord.com',
  'discordapp.com',
]);

function getAllowedOrigins(): Set<string> {
  const configured = (Deno.env.get('ALLOWED_ORIGIN') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowed = getAllowedOrigins();
  const base: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowed.has(origin)) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function safeJsonParse(raw: string): unknown {
  return JSON.parse(raw, (key, value) =>
    key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
  );
}

function sanitizeText(value: unknown, maxLen: number): string {
  const input = String(value ?? '');
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f || code === 60 || code === 62 ? ' ' : input[i];
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeMultilineText(value: unknown, maxLen: number): string {
  const input = String(value ?? '').replace(/\r\n?/g, '\n');
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 0x0a) {
      out += '\n';
    } else if (code <= 0x1f || code === 0x7f || code === 60 || code === 62) {
      out += ' ';
    } else {
      out += input[i];
    }
  }
  return out
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

function isSafeHttpsAssetUrl(rawUrl: unknown): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.length > 500) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidDiscordWebhookUrl(rawUrl: unknown): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.length > 300) return false;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:') return false;
    if (!DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (parsed.search || parsed.hash) return false;
    return /^\/api\/webhooks\/[0-9]{15,24}\/[A-Za-z0-9_-]{30,120}\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = DISCORD_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postToDiscordWebhook(
  webhookUrl: string,
  payload: Record<string, unknown> | FormData,
  timeoutMs = DISCORD_TIMEOUT_MS
): Promise<{ ok: boolean; status: number; error: string | null }> {
  const endpoint = `${webhookUrl.replace(/\/+$/, '')}?wait=true`;
  const isMultipart = payload instanceof FormData;

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchWithTimeout(
      endpoint,
      isMultipart
        ? { method: 'POST', body: payload }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
      timeoutMs
    );

    if (res.ok) {
      return { ok: true, status: res.status, error: null };
    }

    let errText = '';
    let parsed: { message?: string; retry_after?: number } | null = null;
    try {
      errText = await res.text();
      parsed = JSON.parse(errText) as { message?: string; retry_after?: number };
    } catch {
      parsed = null;
    }

    if (res.status === 429 && attempt < 2) {
      const headerRetrySec = Number(res.headers.get('Retry-After') || 0);
      const bodyRetrySec = Number(parsed?.retry_after || 0);
      const rawSec = bodyRetrySec > 0 ? bodyRetrySec : headerRetrySec;
      const waitMs = Math.min(10000, Math.max(1200, Math.ceil(rawSec * 1000) + 250));
      await sleep(waitMs);
      continue;
    }

    const detail = parsed?.message
      ? `Discord rejected webhook (${res.status}): ${sanitizeText(parsed.message, 160)}`
      : `Discord returned HTTP ${res.status}.`;
    return { ok: false, status: res.status, error: detail };
  }

  return { ok: false, status: 429, error: 'Discord rate limit exceeded; retry shortly.' };
}

function getVideoFilename(videoUrl: string, contentType: string): string {
  const lower = videoUrl.toLowerCase();
  if (contentType.includes('webm') || lower.includes('.webm')) return 'showcase.webm';
  if (contentType.includes('quicktime') || lower.includes('.mov')) return 'showcase.mov';
  return 'showcase.mp4';
}

async function dispatchVideoAttachmentOrLink(
  webhookUrl: string,
  videoUrl: string
): Promise<{ ok: boolean; status: number; error: string | null }> {
  try {
    const vidRes = await fetchWithTimeout(videoUrl, { method: 'GET' }, 18000);
    if (vidRes.ok) {
      const declaredLen = Number(vidRes.headers.get('content-length') || 0);
      const contentType = (vidRes.headers.get('content-type') || 'video/mp4').split(';')[0].trim();
      if (!Number.isFinite(declaredLen) || declaredLen <= MAX_DISCORD_VIDEO_UPLOAD_BYTES) {
        const bytes = new Uint8Array(await vidRes.arrayBuffer());
        if (bytes.byteLength > 0 && bytes.byteLength <= MAX_DISCORD_VIDEO_UPLOAD_BYTES) {
          const form = new FormData();
          form.append('payload_json', JSON.stringify({ username: 'Luxe Store' }));
          form.append(
            'files[0]',
            new Blob([bytes], { type: contentType || 'video/mp4' }),
            getVideoFilename(videoUrl, contentType)
          );
          const uploadRes = await postToDiscordWebhook(webhookUrl, form, 28000);
          if (uploadRes.ok) return uploadRes;
        }
      } else {
        await vidRes.body?.cancel?.();
      }
    }
  } catch {
    // Fallback cleanly to direct video URL below
  }

  return await postToDiscordWebhook(webhookUrl, {
    username: 'Luxe Store',
    content: videoUrl,
  });
}

async function buildAndDispatchProductEmbed(
  adminClient: ReturnType<typeof createClient>,
  productId: string,
  webhookUrl: string,
  fallbackCategoryName: string
): Promise<{ ok: boolean; status: number; error: string | null; categoryName: string }> {
  const [{ data: prod, error: prodErr }, { data: imageRows }] = await Promise.all([
    adminClient
      .from('products')
      .select(
        'id, name, slug, sku, brand, category_id, selling_price, original_price, short_description, full_description, main_image_url, video_url, status, categories(id, name, slug)'
      )
      .eq('id', productId)
      .maybeSingle(),
    adminClient
      .from('product_images')
      .select('image_url, display_order, is_primary')
      .eq('product_id', productId)
      .order('is_primary', { ascending: false })
      .order('display_order', { ascending: true })
      .limit(20),
  ]);

  if (prodErr || !prod) {
    return { ok: false, status: 404, error: 'Product not found.', categoryName: fallbackCategoryName };
  }

  const catObj = Array.isArray(prod.categories) ? prod.categories[0] : prod.categories;
  const categoryName = sanitizeText(catObj?.name || fallbackCategoryName || 'Collection', 64) || 'Collection';
  const brandName = sanitizeText(prod.brand || 'Luxe Store', 60) || 'Luxe Store';
  const productUrl = `${STOREFRONT_BASE_URL}/product/${encodeURIComponent(String(prod.slug || prod.id))}`;

  const sellingPrice = Number(prod.selling_price || 0);
  const originalPrice = prod.original_price != null ? Number(prod.original_price) : null;
  const priceLine =
    originalPrice && originalPrice > sellingPrice
      ? `**${formatInr(sellingPrice)}**  ~~${formatInr(originalPrice)}~~`
      : `**${formatInr(sellingPrice)}**`;

  const subtitle =
    sanitizeText(prod.short_description, 160) ||
    sanitizeText(String(prod.full_description || '').split('\n')[0], 160);
  const minimalDesc = [priceLine, subtitle].filter(Boolean).join('\n');

  const galleryUrls = [
    prod.main_image_url,
    ...(imageRows || []).map((r: { image_url?: string }) => r.image_url),
  ]
    .filter((u): u is string => isSafeHttpsAssetUrl(u))
    .filter((u, idx, arr) => arr.indexOf(u) === idx);

  const primaryGroup = galleryUrls.slice(0, 4);
  const mainEmbed: Record<string, unknown> = {
    author: { name: `${brandName} · ${categoryName}` },
    title: sanitizeText(prod.name, 200),
    url: productUrl,
    description: minimalDesc,
    color: 0x7a0914,
  };
  if (primaryGroup[0]) {
    mainEmbed.image = { url: primaryGroup[0] };
  }

  // Additional companion embeds sharing exact same URL group up to 4 photos into one minimal card grid
  const primaryEmbeds: Array<Record<string, unknown>> = [
    mainEmbed,
    ...primaryGroup.slice(1).map((imgUrl) => ({
      url: productUrl,
      image: { url: imgUrl },
    })),
  ];

  const firstRes = await postToDiscordWebhook(webhookUrl, {
    username: 'Luxe Store',
    embeds: primaryEmbeds,
  });
  if (!firstRes.ok) {
    return { ...firstRes, categoryName };
  }

  // Post any remaining gallery photos (5..20) cleanly in 4-photo minimal mosaic chunks
  const remainingPhotos = galleryUrls.slice(4);
  for (let i = 0; i < remainingPhotos.length; i += 4) {
    await sleep(650);
    const chunk = remainingPhotos.slice(i, i + 4);
    const groupUrl = `${productUrl}#gallery-${Math.floor(i / 4) + 2}`;
    const galleryRes = await postToDiscordWebhook(webhookUrl, {
      username: 'Luxe Store',
      embeds: chunk.map((imgUrl) => ({
        url: groupUrl,
        color: 0x7a0914,
        image: { url: imgUrl },
      })),
    });
    if (!galleryRes.ok) {
      return { ...galleryRes, categoryName };
    }
  }

  // Attach/post showcase video if present
  if (isSafeHttpsAssetUrl(prod.video_url)) {
    await sleep(650);
    const vidResult = await dispatchVideoAttachmentOrLink(webhookUrl, String(prod.video_url).trim());
    if (!vidResult.ok) {
      return { ...vidResult, categoryName };
    }
  }

  return { ok: true, status: firstRes.status, error: null, categoryName };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    const origin = req.headers.get('Origin') || '';
    if (origin && !corsHeaders['Access-Control-Allow-Origin']) {
      return new Response('Forbidden origin', { status: 403, headers: corsHeaders });
    }
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405, corsHeaders);
  }

  try {
    const contentLength = Number(req.headers.get('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return jsonResponse({ ok: false, error: 'Request payload exceeds size limit.' }, 413, corsHeaders);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !supabaseServiceRoleKey || !supabaseAnonKey) {
      throw new Error('Server Supabase environment variables are not configured.');
    }

    const authHeader = req.headers.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return jsonResponse({ ok: false, error: 'Authorization required.' }, 401, corsHeaders);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return jsonResponse({ ok: false, error: 'Invalid session.' }, 401, corsHeaders);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey);
    const [{ data: roleRows, error: roleErr }, { data: profileRow }, { data: userRpcAdmin }] =
      await Promise.all([
        adminClient.from('user_roles').select('role').eq('user_id', userData.user.id),
        adminClient.from('profiles').select('is_restricted').eq('id', userData.user.id).maybeSingle(),
        userClient.rpc('is_admin', { check_user_id: userData.user.id }),
      ]);

    const hasAdminRole =
      !roleErr &&
      (roleRows || []).some(
        (r: { role: string }) => r.role === 'admin' || r.role === 'super_admin'
      );
    const isRestricted = profileRow?.is_restricted === true;
    const isAdmin = (!isRestricted && hasAdminRole) || userRpcAdmin === true;

    if (!isAdmin) {
      return jsonResponse({ ok: false, error: 'Administrator privileges required.' }, 403, corsHeaders);
    }

    const rawBody = await req.text().catch(() => '');
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return jsonResponse({ ok: false, error: 'Request payload exceeds size limit.' }, 413, corsHeaders);
    }

    let body: Record<string, unknown>;
    try {
      const parsed = rawBody ? safeJsonParse(rawBody) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400, corsHeaders);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    const action = sanitizeText(body.action || 'publish_product', 32);

    if (action === 'test_webhook') {
      const categoryId = sanitizeText(body.categoryId, 64);
      if (!categoryId) {
        return jsonResponse({ ok: false, error: 'categoryId is required.' }, 400, corsHeaders);
      }

      const [{ data: categoryRow }, { data: webhookRow }] = await Promise.all([
        adminClient.from('categories').select('id, name, slug').eq('id', categoryId).maybeSingle(),
        adminClient
          .from('category_discord_webhooks')
          .select('category_id, webhook_url, is_enabled')
          .eq('category_id', categoryId)
          .maybeSingle(),
      ]);

      if (!categoryRow) {
        return jsonResponse({ ok: false, error: 'Category not found.' }, 404, corsHeaders);
      }
      if (!webhookRow?.webhook_url || !isValidDiscordWebhookUrl(webhookRow.webhook_url)) {
        return jsonResponse(
          { ok: false, error: `Save a valid Discord webhook URL for ${categoryRow.name} before testing.` },
          400,
          corsHeaders
        );
      }

      const result = await postToDiscordWebhook(webhookRow.webhook_url, {
        username: 'Luxe Store',
        embeds: [
          {
            title: `Discord Webhook Connected · ${sanitizeText(categoryRow.name, 60)}`,
            url: `${STOREFRONT_BASE_URL}/collection`,
            description:
              'New products uploaded under this category on Luxe Store will automatically appear here as formatted catalog embeds.',
            color: 0x7a0914,
            fields: [
              { name: 'Category', value: sanitizeText(categoryRow.name, 60), inline: true },
              {
                name: 'Auto-post Status',
                value: webhookRow.is_enabled ? 'Enabled' : 'Paused (Saved only)',
                inline: true,
              },
            ],
            footer: { text: 'Luxe Store · Discord Integration Test' },
            timestamp: new Date().toISOString(),
          },
        ],
      });

      await adminClient
        .from('category_discord_webhooks')
        .update({
          last_sent_at: new Date().toISOString(),
          last_status: result.status,
          last_error: result.error,
        })
        .eq('category_id', categoryId);

      if (!result.ok) {
        return jsonResponse(
          { ok: false, error: result.error || 'Discord webhook test failed.' },
          502,
          corsHeaders
        );
      }

      return jsonResponse(
        {
          ok: true,
          sent: true,
          status: result.status,
          categoryName: categoryRow.name,
        },
        200,
        corsHeaders
      );
    }

    if (action === 'publish_product') {
      const productId = sanitizeText(body.productId, 64);
      if (!productId) {
        return jsonResponse({ ok: false, error: 'productId is required.' }, 400, corsHeaders);
      }

      const { data: prod, error: prodErr } = await adminClient
        .from('products')
        .select('id, category_id, categories(name)')
        .eq('id', productId)
        .maybeSingle();

      if (prodErr || !prod) {
        return jsonResponse({ ok: false, error: 'Product not found.' }, 404, corsHeaders);
      }
      if (!prod.category_id) {
        return jsonResponse(
          { ok: true, skipped: true, reason: 'Product has no category assigned.' },
          200,
          corsHeaders
        );
      }

      const { data: webhookRow } = await adminClient
        .from('category_discord_webhooks')
        .select('category_id, webhook_url, is_enabled')
        .eq('category_id', prod.category_id)
        .maybeSingle();

      const catObj = Array.isArray(prod.categories) ? prod.categories[0] : prod.categories;
      const categoryName = sanitizeText(catObj?.name || 'Collection', 64) || 'Collection';

      if (!webhookRow || !webhookRow.is_enabled || !isValidDiscordWebhookUrl(webhookRow.webhook_url)) {
        return jsonResponse(
          {
            ok: true,
            skipped: true,
            categoryName,
            reason: `No active Discord webhook configured for ${categoryName}.`,
          },
          200,
          corsHeaders
        );
      }

      const result = await buildAndDispatchProductEmbed(
        adminClient,
        productId,
        webhookRow.webhook_url,
        categoryName
      );

      await adminClient
        .from('category_discord_webhooks')
        .update({
          last_sent_at: new Date().toISOString(),
          last_status: result.status,
          last_error: result.error,
        })
        .eq('category_id', prod.category_id);

      if (!result.ok) {
        return jsonResponse(
          { ok: false, error: result.error || 'Discord webhook delivery failed.' },
          502,
          corsHeaders
        );
      }

      return jsonResponse(
        {
          ok: true,
          sent: true,
          status: result.status,
          categoryName: result.categoryName,
        },
        200,
        corsHeaders
      );
    }

    if (action === 'sync_category_products') {
      const categoryId = sanitizeText(body.categoryId, 64);
      if (!categoryId) {
        return jsonResponse({ ok: false, error: 'categoryId is required.' }, 400, corsHeaders);
      }

      const rawOffset = Number(body.offset ?? 0);
      const rawLimit = Number(body.limit ?? 10);
      const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
      const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 12 ? rawLimit : 10;

      const [{ data: categoryRow }, { data: webhookRow }] = await Promise.all([
        adminClient.from('categories').select('id, name, slug').eq('id', categoryId).maybeSingle(),
        adminClient
          .from('category_discord_webhooks')
          .select('category_id, webhook_url, is_enabled')
          .eq('category_id', categoryId)
          .maybeSingle(),
      ]);

      if (!categoryRow) {
        return jsonResponse({ ok: false, error: 'Category not found.' }, 404, corsHeaders);
      }
      if (!webhookRow?.webhook_url || !isValidDiscordWebhookUrl(webhookRow.webhook_url)) {
        return jsonResponse(
          {
            ok: true,
            skipped: true,
            categoryName: categoryRow.name,
            sentCount: 0,
            failedCount: 0,
            total: 0,
            nextOffset: 0,
            hasMore: false,
            reason: `No valid Discord webhook saved for ${categoryRow.name}.`,
          },
          200,
          corsHeaders
        );
      }

      const { data: prodRows, count, error: listErr } = await adminClient
        .from('products')
        .select('id', { count: 'exact' })
        .eq('category_id', categoryId)
        .eq('status', 'active')
        .order('created_at', { ascending: true })
        .range(offset, offset + limit - 1);

      if (listErr) {
        throw new Error(`Could not list products for ${categoryRow.name}: ${listErr.message}`);
      }

      const total = count ?? 0;
      const rows = prodRows || [];
      let sentCount = 0;
      let failedCount = 0;
      let lastStatus = 200;
      let lastError: string | null = null;

      for (let i = 0; i < rows.length; i++) {
        if (i > 0) await sleep(850);
        const dispatch = await buildAndDispatchProductEmbed(
          adminClient,
          rows[i].id,
          webhookRow.webhook_url,
          categoryRow.name
        );
        lastStatus = dispatch.status;
        if (dispatch.ok) {
          sentCount++;
        } else {
          failedCount++;
          lastError = dispatch.error;
        }
      }

      if (rows.length > 0) {
        await adminClient
          .from('category_discord_webhooks')
          .update({
            last_sent_at: new Date().toISOString(),
            last_status: lastStatus,
            last_error: lastError,
          })
          .eq('category_id', categoryId);
      }

      const nextOffset = offset + rows.length;
      return jsonResponse(
        {
          ok: true,
          categoryName: categoryRow.name,
          sentCount,
          failedCount,
          total,
          nextOffset,
          hasMore: nextOffset < total,
          lastError,
        },
        200,
        corsHeaders
      );
    }

    return jsonResponse({ ok: false, error: 'Unsupported action.' }, 400, corsHeaders);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Discord notification failed.';
    console.error('[discord-webhook-notify] Handler error:', message);
    return jsonResponse({ ok: false, error: sanitizeText(message, 240) }, 500, corsHeaders);
  }
});
