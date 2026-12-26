import crypto from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { parseWithAI } from './aiParser.js';
import { forwardCreditToLuxeStore } from './luxeBridge.js';
import { parseFamNotification } from './parser.js';
import { expireOldOrders, matchOrderForTransaction, readDb, writeDb } from './store.js';

const FOLDERS_TO_CHECK = ['[Gmail]/Spam', 'INBOX'];

export const emailPollerState = {
  lastPollAt: null,
  lastSuccessAt: null,
  lastError: null,
  totalMatched: 0,
  totalForwarded: 0,
};

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#8377;|&rupee;/gi, '₹')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function pollGmailOnce({
  user = process.env.GMAIL_USER,
  pass = process.env.GMAIL_APP_PASSWORD,
  expiryMinutes = 15,
} = {}) {
  if (!user || !pass) {
    return { skipped: true, reason: 'GMAIL_USER or GMAIL_APP_PASSWORD not set' };
  }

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
    const db = readDb();
    if (!Array.isArray(db.processedEmailIds)) db.processedEmailIds = [];
    let dbChanged = expireOldOrders(db, expiryMinutes);

    for (const folder of FOLDERS_TO_CHECK) {
      let lock;
      try {
        lock = await client.getMailboxLock(folder);
      } catch {
        continue;
      }

      try {
        const uids = await client.search({ since });
        const recentUids = uids.slice(-20);

        for await (const msg of client.fetch(recentUids, { envelope: true, source: true })) {
          const msgId = msg.envelope?.messageId || `${folder}:${msg.uid}`;
          if (db.processedEmailIds.includes(msgId)) continue;

          const subject = msg.envelope?.subject || '';
          const rawSource = msg.source ? msg.source.toString('utf8') : '';
          const cleanText = stripHtml(rawSource).slice(0, 3000);

          db.processedEmailIds.push(msgId);
          if (db.processedEmailIds.length > 500) {
            db.processedEmailIds = db.processedEmailIds.slice(-300);
          }
          dbChanged = true;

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
            raw: `${subject} | ${parsed.raw.slice(0, 220)}`,
            receivedAt: new Date().toISOString(),
            matchedOrderId: null,
          };

          const matchedOrder = matchOrderForTransaction(db, transaction);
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
            text: parsed.raw.slice(0, 300),
            messageId: msgId,
            source: `famapp_email`,
          });

          if (bridgeResult?.ok) {
            forwardedCount++;
            emailPollerState.totalForwarded += 1;
          }
          transaction.luxeForwarded = Boolean(bridgeResult?.ok);
          db.transactions.unshift(transaction);
        }
      } finally {
        lock.release();
      }
    }

    if (dbChanged) {
      writeDb(db);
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

  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await pollGmailOnce({ user, pass, expiryMinutes });
    } catch (err) {
      emailPollerState.lastError = err instanceof Error ? err.message : 'Email poller error';
      console.error('Email poller error:', emailPollerState.lastError);
    } finally {
      running = false;
    }
  };

  run();
  return setInterval(run, intervalSec * 1000);
}
