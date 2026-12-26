// FamApp (FamPay) & UPI notification parser adapted from famapp-gateway

const DEBIT_KEYWORDS = [
  'you sent',
  'you paid',
  'your payment of',
  'paid to',
  'sent to',
  'debited',
  'failed',
  'declined',
  'requested',
  'requesting',
  'otp',
];

const CREDIT_KEYWORDS = [
  'received',
  'credited',
  'sent you',
  'paid you',
  'added to',
  'got ₹',
  'got rs',
  'deposited',
];

export function parseFamAppNotification({ title = '', text = '', packageName = '' } = {}) {
  const combined = `${title} ${text}`.replace(/\s+/g, ' ').trim();
  if (!combined) return null;

  const lower = combined.toLowerCase();
  if (DEBIT_KEYWORDS.some((kw) => lower.includes(kw))) {
    return null;
  }
  if (!CREDIT_KEYWORDS.some((kw) => lower.includes(kw))) {
    return null;
  }

  const amountMatch = combined.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amountMatch) return null;

  const amount = Number.parseFloat(amountMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
    return null;
  }

  const senderMatch = combined.match(
    /from\s+([A-Za-z0-9 ._-]{2,40}?)(?:\s+(?:on|via|for|utr|ref)|[.!]|$)/i
  );
  const sender = senderMatch ? senderMatch[1].trim() : null;

  const utrMatch = combined.match(/(?:utr|ref(?:\s*no\.?)?)[:\s#-]*([A-Za-z0-9]{8,24})/i);
  const utr = utrMatch ? utrMatch[1].trim().toUpperCase() : null;

  const orderMatch = combined.match(/\b((?:TS|LS)-[0-9]{8}-[A-Z0-9]{4,12}|FAM_[A-F0-9]{8})\b/i);
  const orderNumber = orderMatch ? orderMatch[1].toUpperCase() : null;

  const vpaMatch = combined.match(/\b([a-z0-9._-]{2,40}@[a-z0-9.-]{2,20})\b/i);
  const payerVpa = vpaMatch ? vpaMatch[1].toLowerCase() : null;

  return {
    isCredit: true,
    amount: Math.round(amount * 100) / 100,
    sender,
    utr,
    orderNumber,
    payerVpa,
    packageName: String(packageName || '').trim().slice(0, 80) || null,
    raw: combined.slice(0, 400),
  };
}
