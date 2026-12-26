import crypto from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { parseWithAI } from './aiParser.js';
import { forwardCreditToLuxeStore } from './luxeBridge.js';
import { parseFamNotification } from './parser.js';
import { expireOldOrders, matchOrderForTransaction, readDb, updateDb } from './store.js';

const FOLDERS_TO_CHECK = ['[Gmail]/Spam', 'INBOX'];

export const emailPollerState = {
  lastPollAt: null,
  lastSuccessAt: null,
  lastError: null,
  totalMatched: 0,
  totalForwarded: 0,
};

let activePollPromise = null;

function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#8377;|&rupee;/gi, '₹')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeQuotedPrintable(input) {
  const unfolded = String(input || '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const code = unfolded.charCodeAt(i);
      if (code < 128) {
        bytes.push(code);
      } else {
        bytes.push(...Buffer.from(unfolded[i], 'utf8'));
      }
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function decodeBodyPart(rawBody, encoding = '') {
  const enc = String(encoding || '').trim().toLowerCase();
  if (enc === 'base64') {
    const cleaned = String(rawBody || '').replace(/\s+/g, '');
    try {
      return Buffer.from(cleaned, 'base64').toString('utf8');
    } catch {
      return rawBody;
    }
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintable(rawBody);
  }
  return rawBody;
}

function extractReadableParts(rawEntity, depth = 0) {
  if (!rawEntity || depth > 5) return [];
  const normalized = String(rawEntity).replace(/\r\n/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  if (splitIdx === -1) {
    return [stripHtml(normalized)];
  }

  const headers = normalized.slice(0, splitIdx);
  const body = normalized.slice(splitIdx + 2);
  const contentTypeMatch = headers.match(/content-type:\s*([^\n]+(?:\n[ \t]+[^\n]+)*)/i);
  const contentType = contentTypeMatch ? contentTypeMatch[1].replace(/\n[ \t]+/g, ' ') : '';
  const boundaryMatch = contentType.match(/boundary="?([^";\s]+)"?/i);

  if (boundaryMatch && /multipart\//i.test(contentType)) {
    const boundary = boundaryMatch[1];
    const chunks = body.split(`--${boundary}`);
    const out = [];
    for (const chunk of chunks) {
      const trimmed = chunk.trim();
      if (!trimmed || trimmed === '--') continue;
      out.push(...extractReadableParts(trimmed, depth + 1));
    }
    return out;
  }

  if (contentType && !/text\/(plain|html)/i.test(contentType)) {
    return [];
  }

  const encMatch = headers.match(/content-transfer-encoding:\s*([^\s;\n]+)/i);
  const decoded = decodeBodyPart(body, encMatch ? encMatch[1] : '');
  const clean = /text\/html/i.test(contentType) ? stripHtml(decoded) : decoded.replace(/\s+/g, ' ').trim();
  return clean ? [clean] : [];
}

/**
 * Strips raw SMTP/MIME headers (Received:, Delivered-To:, DKIM) and decodes base64/quoted-printable
 * text/plain + text/html parts so parsers never match mail-server hops as sender names.
 */
export function extractCleanEmailText(rawSource) {
  const parts = extractReadableParts(rawSource);
  if (parts.length > 0) {
    return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 3000);
  }
  const normalized = String(rawSource || '').replace(/\r\n/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  const bodyOnly = splitIdx === -1 ? normalized : normalized.slice(splitIdx + 2);
  return stripHtml(bodyOnly).slice(0, 3000);
}

export async function pollGmailOnce({
  user = process.env.GMAIL_USER,
  pass = process.env.GMAIL_APP_PASSWORD,
  expiryMinutes = 15,
} = {}) {
  if (!user || !pass) {
    return { skipped: true, reason: 'GMAIL_USER or GMAIL_APP_PASSWORD not set' };
  }

  if (activePollPromise) {
    return activePollPromise;
  }

  activePollPromise = (async () => {
    emailPollerState.lastPollAt = new Date().toISOString();

    const client = new ImapFlow({
      host: 'imap.gmail.com',
      port: 993,
      secure: true,
      auth: { user, pass },
      logger: false,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
    });

    await client.connect();
    let matchedCount = 0;
    let forwardedCount = 0;

    try {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const snapshot = readDb();
      const seenIds = new Set(Array.isArray(snapshot.processedEmailIds) ? snapshot.processedEmailIds : []);

      for (const folder of FOLDERS_TO_CHECK) {
        let lock;
        try {
          lock = await client.getMailboxLock(folder);
        } catch {
          continue;
        }

        try {
          const uids = await client.search({ since });
          const recentUids = [...uids].sort((a, b) => a - b).slice(-25);

          for await (const msg of client.fetch(recentUids, { envelope: true, source: true })) {
            const msgId = msg.envelope?.messageId || `${folder}:${msg.uid}`;
            if (seenIds.has(msgId)) continue;
            seenIds.add(msgId);

            const subject = msg.envelope?.subject || '';
            const rawSource = msg.source ? msg.source.toString('utf8') : '';
            const cleanText = extractCleanEmailText(rawSource);

            // Always persist processedEmailId atomically without clobbering concurrent orders
            updateDb((db) => {
              if (!Array.isArray(db.processedEmailIds)) db.processedEmailIds = [];
              if (!db.processedEmailIds.includes(msgId)) {
                db.processedEmailIds.push(msgId);
                if (db.processedEmailIds.length > 500) {
                  db.processedEmailIds = db.processedEmailIds.slice(-300);
                }
              }
            });

            let parsed = parseFamNotification({ title: subject, text: cleanText });
            if (!parsed) {
              parsed = await parseWithAI({ title: subject, text: cleanText });
            }
            if (!parsed) continue;

            const txId = `TX_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
            const transaction = {
              txId,
              amount: parsed.amount,
              sender: parsed.sender,
              utr: parsed.utr,
              orderNumber: parsed.orderNumber || null,
              payerVpa: parsed.payerVpa || null,
              source: `email:${folder}`,
              raw: `${subject} | ${cleanText.slice(0, 220)}`,
              receivedAt: new Date().toISOString(),
              matchedOrderId: null,
            };

            const { result: matchedOrder } = updateDb((db) => {
              expireOldOrders(db, expiryMinutes);
              const matched = matchOrderForTransaction(db, transaction);
              db.transactions.unshift(transaction);
              if (db.transactions.length > 300) {
                db.transactions = db.transactions.slice(0, 300);
              }
              return matched;
            });

            if (matchedOrder) {
              matchedCount++;
              emailPollerState.totalMatched += 1;
            }

            const bridgeResult = await forwardCreditToLuxeStore({
              amount: parsed.amount,
              utr: parsed.utr,
              sender: parsed.sender,
              payerVpa: parsed.payerVpa,
              orderNumber: parsed.orderNumber,
              title: subject,
              text: cleanText.slice(0, 300),
              messageId: msgId,
              source: 'famapp_email',
            });

            if (bridgeResult?.ok) {
              forwardedCount++;
              emailPollerState.totalForwarded += 1;
              updateDb((db) => {
                const row = db.transactions.find((t) => t.txId === txId);
                if (row) row.luxeForwarded = true;
              });
            }
          }
        } finally {
          lock.release();
        }
      }

      emailPollerState.lastSuccessAt = new Date().toISOString();
      emailPollerState.lastError = null;
    } catch (err) {
      emailPollerState.lastError = err instanceof Error ? err.message : 'IMAP poll error';
      throw err;
    } finally {
      await client.logout().catch(() => {});
    }

    return { matchedCount, forwardedCount };
  })().finally(() => {
    activePollPromise = null;
  });

  return activePollPromise;
}

export function startEmailPoller({ expiryMinutes = 15 } = {}) {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  const intervalSec = Math.max(4, Number(process.env.EMAIL_POLL_SECONDS) || 15);

  if (!user || !pass) {
    console.log('Email poller disabled (GMAIL_USER / GMAIL_APP_PASSWORD not set)');
    return null;
  }

  console.log(`Email poller enabled for ${user} (checking Spam & INBOX every ${intervalSec}s)`);

  const run = async () => {
    try {
      await pollGmailOnce({ user, pass, expiryMinutes });
    } catch (err) {
      emailPollerState.lastError = err instanceof Error ? err.message : 'Email poller error';
      console.error('Email poller error:', emailPollerState.lastError);
    }
  };

  run();
  return setInterval(run, intervalSec * 1000);
}
