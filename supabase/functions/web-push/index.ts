// Hardened Supabase Edge Function: web-push
// - Action 'public_key': Returns (and lazily bootstraps server-side) the VAPID public key
// - Action 'send_broadcast': Admin-only Chrome Web Push sender using pure WebCrypto RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256)
// - Enforces strict HTTPS Web Push host allowlist to prevent SSRF

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const ALLOWED_ORIGINS = new Set([
  'https://luxestore.rz.pe',
  'https://youixtxcfluaskmylqmp.supabase.co',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
const MAX_REQUEST_BYTES = 16384;
const PUSH_TIMEOUT_MS = 10000;
const STOREFRONT_BASE = 'https://luxestore.rz.pe';

const PUSH_ENDPOINT_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
];

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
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

function safeJsonParse(raw: string): unknown {
  return JSON.parse(raw, (key, value) =>
    key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
  );
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function isAllowedPushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return PUSH_ENDPOINT_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function sanitizeTargetUrl(rawUrl: unknown): string {
  const clean = String(rawUrl || '/').trim().slice(0, 300);
  if (!clean) return '/';
  if (clean.startsWith('/') && !clean.startsWith('//')) {
    return clean;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.origin === STOREFRONT_BASE) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
    }
  } catch {
    // Fallback below
  }
  return '/';
}

function sanitizeSafeHttpsImage(rawUrl: unknown): string | null {
  const clean = String(rawUrl || '').trim().slice(0, 500);
  if (!clean) return null;
  if (clean.startsWith('/') && !clean.startsWith('//')) {
    return `${STOREFRONT_BASE}${clean}`;
  }
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function ensureVapidConfig(supabaseAdmin: ReturnType<typeof createClient>) {
  const { data: existing } = await supabaseAdmin
    .from('push_vapid_config')
    .select('public_key, private_jwk, subject')
    .eq('id', 'default')
    .maybeSingle();

  if (existing?.public_key && existing?.private_jwk) {
    return existing as { public_key: string; private_jwk: JsonWebKey; subject: string };
  }

  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const publicKeyB64 = base64UrlEncode(rawPub);
  const subject = 'mailto:store@luxestore.rz.pe';

  const { error: insErr } = await supabaseAdmin.from('push_vapid_config').upsert({
    id: 'default',
    public_key: publicKeyB64,
    private_jwk: privateJwk,
    subject,
  });

  if (insErr) {
    const { data: retry } = await supabaseAdmin
      .from('push_vapid_config')
      .select('public_key, private_jwk, subject')
      .eq('id', 'default')
      .maybeSingle();
    if (retry?.public_key && retry?.private_jwk) {
      return retry as { public_key: string; private_jwk: JsonWebKey; subject: string };
    }
    throw new Error(`Could not initialize VAPID config: ${insErr.message}`);
  }

  return { public_key: publicKeyB64, private_jwk: privateJwk, subject };
}

async function signVapidJwt(
  audienceOrigin: string,
  subject: string,
  privateJwk: JsonWebKey
): Promise<string> {
  const enc = new TextEncoder();
  const headerB64 = base64UrlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payloadB64 = base64UrlEncode(
    enc.encode(JSON.stringify({ aud: audienceOrigin, exp, sub: subject }))
  );
  const signingInput = enc.encode(`${headerB64}.${payloadB64}`);

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, signingInput)
  );
  return `${headerB64}.${payloadB64}.${base64UrlEncode(signature)}`;
}

async function encryptWebPushPayload(
  payloadText: string,
  uaPublicB64: string,
  authSecretB64: string
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const uaPublicBytes = base64UrlDecode(uaPublicB64);
  const authSecret = base64UrlDecode(authSecretB64);
  if (uaPublicBytes.length !== 65 || authSecret.length !== 16) {
    throw new Error('Invalid Web Push subscription key lengths.');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, ephemeral.privateKey, 256)
  );

  const sharedHkdfKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, [
    'deriveBits',
  ]);
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes);
  const ikm = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: keyInfo },
      sharedHkdfKey,
      256
    )
  );

  const ikmHkdfKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cekBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: enc.encode('Content-Encoding: aes128gcm\0'),
      },
      ikmHkdfKey,
      128
    )
  );
  const nonceBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: enc.encode('Content-Encoding: nonce\0'),
      },
      ikmHkdfKey,
      96
    )
  );

  const cekKey = await crypto.subtle.importKey('raw', cekBytes, 'AES-GCM', false, ['encrypt']);
  const plaintext = concatBytes(enc.encode(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonceBytes }, cekKey, plaintext)
  );

  const rsBytes = new Uint8Array([0x00, 0x00, 0x10, 0x00]); // 4096
  const idlenBytes = new Uint8Array([asPublicBytes.length]); // 65
  return concatBytes(salt, rsBytes, idlenBytes, asPublicBytes, ciphertext);
}

async function sendSinglePush(
  sub: { id: string; endpoint: string; p256dh: string; auth: string },
  payloadJson: string,
  vapid: { public_key: string; private_jwk: JsonWebKey; subject: string }
): Promise<{ id: string; ok: boolean; status: number; expired: boolean; error?: string }> {
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    return { id: sub.id, ok: false, status: 400, expired: true, error: 'Unsupported endpoint host.' };
  }

  const audience = new URL(sub.endpoint).origin;
  const jwt = await signVapidJwt(audience, vapid.subject, vapid.private_jwk);
  const body = await encryptWebPushPayload(payloadJson, sub.p256dh, sub.auth);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS);
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${jwt}, k=${vapid.public_key}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'normal',
      },
      body,
      signal: controller.signal,
    });
    if (res.status === 200 || res.status === 201 || res.status === 202) {
      return { id: sub.id, ok: true, status: res.status, expired: false };
    }
    const errText = sanitizeText(await res.text().catch(() => ''), 160);
    const expired = res.status === 404 || res.status === 410;
    return {
      id: sub.id,
      ok: false,
      status: res.status,
      expired,
      error: errText || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      id: sub.id,
      ok: false,
      status: 0,
      expired: false,
      error: err instanceof Error ? err.message : 'Push network timeout',
    };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405, corsHeaders);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse({ ok: false, error: 'Server environment is misconfigured.' }, 500, corsHeaders);
  }

  const rawBody = await req.text();
  if (rawBody.length > MAX_REQUEST_BYTES) {
    return jsonResponse({ ok: false, error: 'Payload too large.' }, 413, corsHeaders);
  }

  let body: Record<string, unknown> = {};
  try {
    body = rawBody ? (safeJsonParse(rawBody) as Record<string, unknown>) : {};
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body.' }, 400, corsHeaders);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const action = String(body.action || 'public_key').trim();

  if (action === 'public_key') {
    try {
      const vapid = await ensureVapidConfig(supabaseAdmin);
      return jsonResponse(
        { ok: true, publicKey: vapid.public_key, subject: vapid.subject },
        200,
        corsHeaders
      );
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : 'VAPID setup failed.' },
        500,
        corsHeaders
      );
    }
  }

  if (action !== 'send_broadcast') {
    return jsonResponse({ ok: false, error: 'Unsupported action.' }, 400, corsHeaders);
  }

  // Strict Admin Auth Verification
  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ ok: false, error: 'Missing bearer token.' }, 401, corsHeaders);
  }

  const supabaseUserClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userRes, error: userErr } = await supabaseUserClient.auth.getUser();
  if (userErr || !userRes?.user?.id) {
    return jsonResponse({ ok: false, error: 'Invalid or expired user session.' }, 401, corsHeaders);
  }

  const adminUserId = userRes.user.id;
  const { data: roleRow } = await supabaseAdmin
    .from('user_roles')
    .select('role')
    .eq('user_id', adminUserId)
    .in('role', ['admin', 'super_admin'])
    .maybeSingle();

  if (!roleRow) {
    return jsonResponse({ ok: false, error: 'Admin privileges required.' }, 403, corsHeaders);
  }

  const title = sanitizeText(body.title, 80);
  const messageBody = sanitizeText(body.body, 200);
  if (title.length < 2 || messageBody.length < 2) {
    return jsonResponse(
      { ok: false, error: 'Notification title and message body are required.' },
      400,
      corsHeaders
    );
  }

  const targetUrl = sanitizeTargetUrl(body.targetUrl);
  const imageUrl = sanitizeSafeHttpsImage(body.imageUrl);
  const audienceRaw = String(body.audience || 'all').trim();
  const audience = ['all', 'signed_in', 'guests', 'city'].includes(audienceRaw)
    ? audienceRaw
    : 'all';
  const audienceCity = sanitizeText(body.city, 80);

  let query = supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id, city')
    .eq('is_active', true);

  if (audience === 'signed_in') {
    query = query.not('user_id', 'is', null);
  } else if (audience === 'guests') {
    query = query.is('user_id', null);
  } else if (audience === 'city' && audienceCity) {
    query = query.ilike('city', audienceCity);
  }

  const { data: subs, error: subsErr } = await query.limit(500);
  if (subsErr) {
    return jsonResponse(
      { ok: false, error: `Could not load push subscribers: ${subsErr.message}` },
      500,
      corsHeaders
    );
  }

  const activeSubs = Array.isArray(subs) ? subs : [];
  const vapid = await ensureVapidConfig(supabaseAdmin);

  const notificationPayload = JSON.stringify({
    title,
    body: messageBody,
    url: targetUrl,
    icon: `${STOREFRONT_BASE}/hero-collection.png`,
    badge: `${STOREFRONT_BASE}/favicon.svg`,
    image: imageUrl || undefined,
    tag: `luxe-drop-${Date.now()}`,
  });

  let sentCount = 0;
  let failedCount = 0;
  const expiredIds: string[] = [];

  for (let i = 0; i < activeSubs.length; i += 20) {
    const batch = activeSubs.slice(i, i + 20);
    const results = await Promise.all(
      batch.map((sub) => sendSinglePush(sub, notificationPayload, vapid))
    );
    for (const r of results) {
      if (r.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
        if (r.expired) expiredIds.push(r.id);
      }
    }
  }

  if (expiredIds.length > 0) {
    await supabaseAdmin
      .from('push_subscriptions')
      .update({ is_active: false, last_error: 'Subscription expired (404/410)', updated_at: nowIso() })
      .in('id', expiredIds);
  }

  const { data: campaign } = await supabaseAdmin
    .from('push_campaigns')
    .insert({
      title,
      body: messageBody,
      target_url: targetUrl,
      image_url: imageUrl,
      audience,
      audience_city: audience === 'city' ? audienceCity || null : null,
      sent_count: sentCount,
      failed_count: failedCount,
      sent_by: adminUserId,
    })
    .select('id, title, body, target_url, audience, audience_city, sent_count, failed_count, created_at')
    .single();

  return jsonResponse(
    {
      ok: true,
      sentCount,
      failedCount,
      deactivatedCount: expiredIds.length,
      totalTargeted: activeSubs.length,
      campaign: campaign || null,
    },
    200,
    corsHeaders
  );
});

function nowIso(): string {
  return new Date().toISOString();
}
