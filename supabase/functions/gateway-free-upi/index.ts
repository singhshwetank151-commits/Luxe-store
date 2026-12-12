// Hardened Supabase Edge Function: gateway-free-upi
// - Trusted-origin CORS allowlist (never falls back to wildcard '*')
// - 64 KB request size limit + prototype-pollution-safe JSON parsing
// - Secret read strictly from x-gateway-free-secret header with SHA-256 constant-time check
// - External fetches enforce deadline across headers + validated Apps Script redirects + JSON body
// - Atomic rate-limit window claim (`claim_rate_limit_window`) & checked DB reconciliation

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://youixtxcfluaskmylqmp.supabase.co',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];
const MAX_REQUEST_BYTES = 65536;
const FETCH_TIMEOUT_MS = 10000;
const MAX_REDIRECT_HOPS = 3;

function getAllowedOrigins(): Set<string> {
  const configured = (Deno.env.get('ALLOWED_ORIGIN') || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowed = getAllowedOrigins();
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-gateway-free-secret',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && allowed.has(origin)) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

function safeJsonParse(raw: string): unknown {
  return JSON.parse(raw, (key, value) =>
    key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
  );
}

async function readSafeJsonBody(
  req: Request
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const contentLength = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return { ok: false, status: 413, error: 'Request payload exceeds size limit.' };
  }
  const raw = await req.text().catch(() => '');
  if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) {
    return { ok: false, status: 413, error: 'Request payload exceeds size limit.' };
  }
  try {
    const parsed = safeJsonParse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Invalid JSON request body.' };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body.' };
  }
}

function isAllowedAppsScriptUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'script.google.com' ||
      parsed.hostname === 'script.googleusercontent.com'
    );
  } catch {
    return false;
  }
}

// Keep timeout deadline active across Google Apps Script redirects and JSON body parsing
async function fetchAppsScriptJsonWithTimeout(
  initialUrl: string,
  payload: Record<string, unknown>,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let currentUrl = initialUrl;
    let method: 'POST' | 'GET' = 'POST';
    let body: string | undefined = JSON.stringify(payload);

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      if (!isAllowedAppsScriptUrl(currentUrl)) {
        throw new Error('Blocked redirect to non-allowlisted Apps Script host.');
      }

      const res = await fetch(currentUrl, {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: method === 'POST' ? { 'Content-Type': 'text/plain;charset=utf-8' } : undefined,
        body,
      });

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECT_HOPS) {
          throw new Error('Apps Script redirect could not be followed.');
        }
        currentUrl = new URL(location, currentUrl).toString();
        if (res.status === 301 || res.status === 302 || res.status === 303) {
          method = 'GET';
          body = undefined;
        }
        continue;
      }

      if (!res.ok) {
        throw new Error(`Apps Script returned HTTP ${res.status}`);
      }

      const rawText = await res.text();
      const parsed = safeJsonParse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Apps Script returned malformed JSON.');
      }
      return parsed as Record<string, unknown>;
    }

    throw new Error('Apps Script redirect limit exceeded.');
  } finally {
    clearTimeout(timer);
  }
}

async function timingSafeEqualHashed(a: string, b: string): Promise<boolean> {
  const cleanA = a.trim();
  const cleanB = b.trim();
  if (!cleanA || !cleanB) return false;
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(cleanA)),
    crypto.subtle.digest('SHA-256', encoder.encode(cleanB)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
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
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const gatewayFreeSecret = Deno.env.get('GATEWAY_FREE_UPI_SECRET') || '';

    if (!supabaseUrl || !supabaseServiceRoleKey || !supabaseAnonKey) {
      throw new Error('Server Supabase environment variables are not configured.');
    }

    const parsedBody = await readSafeJsonBody(req);
    if (!parsedBody.ok) {
      return new Response(JSON.stringify({ ok: false, error: parsedBody.error }), {
        status: parsedBody.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = parsedBody.data;
    const action = String(body.action || '');
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey);

    // ACTION 1: DIRECT BANK CREDIT WEBHOOK FROM GOOGLE APPS SCRIPT
    if (action === 'webhook_bank_credit') {
      const providedSecret = req.headers.get('x-gateway-free-secret') || '';

      if (!gatewayFreeSecret || !(await timingSafeEqualHashed(providedSecret, gatewayFreeSecret))) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Unauthorized gateway-free webhook secret.' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const paidAmount = Number(body.amount);
      const utr = String(body.utr || '').trim();
      const payerName = body.payer ? String(body.payer).trim().slice(0, 120) : null;
      const payerVpa = body.vpa ? String(body.vpa).trim().slice(0, 120) : null;
      const messageId = body.message_id ? String(body.message_id).trim().slice(0, 160) : null;
      const orderId = body.order_id ? String(body.order_id).trim() : null;

      if (!Number.isFinite(paidAmount) || paidAmount <= 0 || !utr) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Valid amount and utr are required.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const { data: rpcResult, error: rpcError } = await adminClient.rpc(
        'reconcile_gateway_free_upi_credit',
        {
          p_paid_amount: paidAmount,
          p_utr_number: utr,
          p_payer_name: payerName,
          p_payer_vpa: payerVpa,
          p_gmail_message_id: messageId,
          p_order_id: orderId,
        }
      );

      if (rpcError) throw rpcError;

      return new Response(JSON.stringify({ ok: true, result: rpcResult }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // AUTHENTICATED CUSTOMER ACTIONS
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid authentication session.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const orderId = String(body.order_id || '');
    if (!orderId) {
      return new Response(JSON.stringify({ error: 'order_id is required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Strict object-level ownership check
    const { data: order, error: orderErr } = await adminClient
      .from('orders')
      .select('*, payments(*)')
      .eq('id', orderId)
      .eq('user_id', user.id)
      .single();

    if (orderErr || !order) {
      return new Response(JSON.stringify({ error: 'Order not found.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: bridgeUrlRpc } = await adminClient.rpc('get_private_gateway_bridge_url');
    const rawAppsScriptUrl =
      Deno.env.get('GATEWAY_FREE_APPS_SCRIPT_URL') ||
      (typeof bridgeUrlRpc === 'string' ? bridgeUrlRpc : '') ||
      '';
    const appsScriptUrl = isAllowedAppsScriptUrl(rawAppsScriptUrl) ? rawAppsScriptUrl : '';
    const paymentRow = Array.isArray(order.payments) ? order.payments[0] : null;
    const expectedAmount = Number(order.unique_payable_amount ?? order.final_amount);

    if (action === 'register_bridge') {
      if (!appsScriptUrl || !paymentRow) {
        return new Response(
          JSON.stringify({
            ok: true,
            bridged: false,
            amount: expectedAmount.toFixed(2),
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Atomically claim single bridge registration per payment row across retries & races
      const { data: claimData, error: claimErr } = await adminClient.rpc(
        'claim_gateway_registration',
        { p_payment_id: paymentRow.id }
      );

      if (claimErr || !claimData || typeof claimData !== 'object') {
        return new Response(
          JSON.stringify({ ok: false, bridged: false, error: 'Could not claim UPI bridge slot.' }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const claimStatus = (claimData as Record<string, unknown>).status;
      if (claimStatus === 'existing') {
        return new Response(
          JSON.stringify({
            ok: true,
            bridged: true,
            reused: true,
            data: {
              id: (claimData as Record<string, unknown>).reg_id,
              token: (claimData as Record<string, unknown>).token,
            },
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      if (claimStatus === 'in_flight') {
        for (let attempt = 0; attempt < 2; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          const { data: polledPay } = await adminClient
            .from('payments')
            .select('gateway_free_reg_id, gateway_free_token')
            .eq('id', paymentRow.id)
            .maybeSingle();

          if (polledPay?.gateway_free_reg_id) {
            return new Response(
              JSON.stringify({
                ok: true,
                bridged: true,
                reused: true,
                data: {
                  id: polledPay.gateway_free_reg_id,
                  token: polledPay.gateway_free_token,
                },
              }),
              { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
        }

        return new Response(
          JSON.stringify({ ok: false, bridged: false, error: 'Bridge registration in progress. Retry shortly.' }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const customer = (order.customer_snapshot || {}) as Record<string, string>;
      let gsJson: Record<string, unknown> | null = null;
      try {
        gsJson = await fetchAppsScriptJsonWithTimeout(appsScriptUrl, {
          action: 'register',
          site: 'timessellers',
          order_id: order.id,
          order_number: order.order_number,
          exact_amount: expectedAmount,
          name: customer.full_name || 'TIMESSELLERS Client',
          email: customer.email || `${order.order_number.toLowerCase()}@timessellers.com`,
          phone: customer.phone || '9999999999',
          website: '',
        });
      } catch (err) {
        try {
          const { error: relErr } = await adminClient.rpc('complete_gateway_registration', {
            p_payment_id: paymentRow.id,
            p_reg_id: null,
            p_token: null,
            p_success: false,
          });
          if (relErr) {
            console.error('Failed to release gateway bridge claim after upstream error:', relErr.message);
          }
        } catch (relThrown) {
          console.error('Exception releasing gateway bridge claim after upstream error:', relThrown);
        }
        throw err;
      }

      const gsData =
        gsJson?.data && typeof gsJson.data === 'object' && !Array.isArray(gsJson.data)
          ? (gsJson.data as Record<string, unknown>)
          : null;
      const regId = Number(gsData?.id);

      if (!gsJson?.ok || !gsData || !Number.isFinite(regId) || regId <= 0) {
        try {
          const { error: relErr } = await adminClient.rpc('complete_gateway_registration', {
            p_payment_id: paymentRow.id,
            p_reg_id: null,
            p_token: null,
            p_success: false,
          });
          if (relErr) {
            console.error('Failed to release gateway bridge claim on non-ok response:', relErr.message);
          }
        } catch (relThrown) {
          console.error('Exception releasing gateway bridge claim on non-ok response:', relThrown);
        }

        return new Response(
          JSON.stringify({
            ok: true,
            bridged: false,
            data: null,
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Retry persistence up to 3 times; never release lock or report bridged: true if DB write fails
      let savedRecord: Record<string, unknown> | null = null;
      let persistError: unknown = null;
      for (let saveAttempt = 0; saveAttempt < 3; saveAttempt++) {
        const { data: savedData, error: persistErr } = await adminClient.rpc(
          'complete_gateway_registration',
          {
            p_payment_id: paymentRow.id,
            p_reg_id: regId,
            p_token: String(gsData.token || paymentRow.gateway_free_token || ''),
            p_success: true,
          }
        );
        if (!persistErr && savedData && typeof savedData === 'object') {
          savedRecord = savedData as Record<string, unknown>;
          persistError = null;
          break;
        }
        persistError = persistErr;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }

      if (persistError || !savedRecord) {
        return new Response(
          JSON.stringify({
            ok: false,
            bridged: false,
            error: 'Could not persist UPI bridge registration.',
          }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          bridged: true,
          data: {
            id: savedRecord.reg_id ?? regId,
            token: savedRecord.token ?? String(gsData.token || paymentRow.gateway_free_token || ''),
          },
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (action === 'sync_order_status') {
      if (order.payment_status === 'confirmed') {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'Paid',
            payment_status: 'confirmed',
            utr: order.payment_reference,
            amount: expectedAmount.toFixed(2),
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const isExpired =
        Boolean(order.payment_expires_at) && new Date(order.payment_expires_at).getTime() < Date.now();

      const rateKey = `upi_poll:${order.id}`;

      if (!isExpired && appsScriptUrl && paymentRow?.gateway_free_reg_id) {
        // Atomic 10s rate-limit claim so concurrent polls do not double-hit Apps Script
        const { data: claimed, error: claimErr } = await adminClient.rpc(
          'claim_rate_limit_window',
          {
            p_rate_key: rateKey,
            p_cooldown_seconds: 10,
          }
        );

        if (!claimErr && claimed === true) {
          try {
            const gsJson = await fetchAppsScriptJsonWithTimeout(appsScriptUrl, {
              action: 'status',
              site: 'timessellers',
              id: paymentRow.gateway_free_reg_id,
              token: paymentRow.gateway_free_token,
            });
            const gsData =
              gsJson.data && typeof gsJson.data === 'object' && !Array.isArray(gsJson.data)
                ? (gsJson.data as Record<string, unknown>)
                : null;
            const reportedAmount = Number(gsData?.amount);
            const paiseMatch =
              Number.isFinite(reportedAmount) &&
              Math.round(reportedAmount * 100) === Math.round(expectedAmount * 100);

            if (gsJson.ok && gsData?.status === 'Paid' && gsData?.utr && paiseMatch) {
              const { data: reconciled, error: reconcileErr } = await adminClient.rpc(
                'reconcile_gateway_free_upi_credit',
                {
                  p_paid_amount: expectedAmount,
                  p_utr_number: String(gsData.utr),
                  p_payer_name: gsData.payer || null,
                  p_payer_vpa: gsData.vpa || null,
                  p_gmail_message_id: `gs_row_${paymentRow.gateway_free_reg_id}`,
                  p_order_id: order.id,
                }
              );

              if (!reconcileErr && (reconciled as Record<string, unknown> | null)?.status === 'confirmed') {
                return new Response(
                  JSON.stringify({
                    ok: true,
                    status: 'Paid',
                    payment_status: 'confirmed',
                    utr: String(gsData.utr),
                    reconciled,
                  }),
                  { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
              }
            }
          } catch {
            // Fall through and check latest committed DB state below
          }
        }
      }

      // Always reflect committed DB status and expiry if updated concurrently
      const { data: latestOrder, error: latestOrderErr } = await adminClient
        .from('orders')
        .select('payment_status, payment_reference, payment_expires_at, payments(status)')
        .eq('id', order.id)
        .maybeSingle();

      if (latestOrderErr) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: 'Unable to verify committed payment status. Please retry shortly.',
          }),
          { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const committedPaymentStatus = latestOrder?.payment_status || order.payment_status;
      const committedPaymentRow = Array.isArray(latestOrder?.payments)
        ? latestOrder.payments[0]
        : paymentRow;
      const latestExpiresAt = latestOrder ? latestOrder.payment_expires_at : order.payment_expires_at;
      const committedIsExpired =
        Boolean(latestExpiresAt) && new Date(latestExpiresAt).getTime() < Date.now();

      if (committedPaymentStatus === 'confirmed') {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'Paid',
            payment_status: 'confirmed',
            utr: latestOrder?.payment_reference || order.payment_reference,
            amount: expectedAmount.toFixed(2),
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          status:
            committedPaymentStatus === 'payment_verification'
              ? 'Review'
              : committedPaymentRow?.status === 'expired' || committedIsExpired
              ? 'Expired'
              : 'Pending',
          payment_status: committedPaymentStatus,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: `Unknown action: ${action}` }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Unexpected payment gateway error.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
