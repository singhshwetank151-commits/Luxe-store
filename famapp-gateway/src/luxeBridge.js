/**
 * Forwards verified incoming credits from famapp-gateway (Gmail IMAP, MacroDroid, or AI fallback)
 * directly to Luxe Store's Supabase `gateway-free-upi` Edge Function so orders confirm automatically.
 */
export async function forwardCreditToLuxeStore({
  amount,
  utr = null,
  sender = null,
  payerVpa = null,
  orderNumber = null,
  title = '',
  text = '',
  packageName = 'com.fampay.in',
  messageId = '',
  source = 'famapp_gateway',
  fetchImpl = globalThis.fetch,
} = {}) {
  const webhookUrl = String(process.env.LUXE_WEBHOOK_URL || '').trim();
  const webhookSecret = String(process.env.LUXE_WEBHOOK_SECRET || '').trim();

  if (!webhookUrl || !webhookSecret) {
    return { skipped: true, reason: 'LUXE_WEBHOOK_URL or LUXE_WEBHOOK_SECRET not configured' };
  }

  try {
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gateway-free-secret': webhookSecret,
      },
      body: JSON.stringify({
        action: 'webhook_fam_notification',
        title: title || 'FamApp Gateway',
        text: text || `Received ₹${Number(amount).toFixed(2)}`,
        packageName,
        amount,
        utr_number: utr,
        payer_name: sender,
        payer_vpa: payerVpa,
        order_number: orderNumber,
        gmail_message_id: messageId || undefined,
        source,
      }),
      signal: AbortSignal.timeout(12000),
    });

    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Luxe webhook forward failed',
    };
  }
}
