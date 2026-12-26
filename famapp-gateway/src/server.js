import 'dotenv/config';
import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { parseWithAI } from './aiParser.js';
import { emailPollerState, pollGmailOnce, startEmailPoller } from './emailPoller.js';
import { forwardCreditToLuxeStore } from './luxeBridge.js';
import { parseFamNotification } from './parser.js';
import { expireOldOrders, matchOrderForTransaction, readDb, updateDb } from './store.js';

export function createGatewayApp({ dataDir = '', fetchImpl = globalThis.fetch } = {}) {
  const app = express();
  const router = express.Router();

  const getApiKey = () => String(process.env.API_KEY || '').trim();
  const getUpiId = () => String(process.env.UPI_ID || 'shw2100@ibl').trim();
  const getMerchantName = () => String(process.env.MERCHANT_NAME || 'TIMESSELLERS').trim();
  const getExpiryMinutes = () => Math.max(1, Number(process.env.ORDER_EXPIRY_MINUTES) || 15);
  const basePath = String(process.env.BASE_PATH || '/famapp-gateway').replace(/\/+$/, '');

  app.use(cors());
  app.use(express.json());

  function requireApiKey(req, res, next) {
    const expected = getApiKey();
    if (!expected) return next();
    const provided = req.headers['x-api-key'] || req.headers['x-gateway-free-secret'] || req.query.apiKey;
    if (provided !== expected) {
      return res.status(401).json({ ok: false, error: 'Invalid or missing x-api-key' });
    }
    return next();
  }

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'famapp-gateway',
      time: new Date().toISOString(),
      merchantName: getMerchantName(),
      upiIdConfigured: Boolean(getUpiId()),
      gmailConfigured: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
      aiConfigured: Boolean(process.env.FREEMODEL_API_KEYS || process.env.FREEMODEL_API_KEY),
      luxeBridgeConfigured: Boolean(process.env.LUXE_WEBHOOK_URL && process.env.LUXE_WEBHOOK_SECRET),
      emailPoller: emailPollerState,
    });
  });

  function buildOrderSession({ amount, note = '', metadata = {}, uniquePaise = true, deviceId = null }) {
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 10000000) {
      return null;
    }

    const expiryMinutes = getExpiryMinutes();
    const { result: order } = updateDb((db) => {
      expireOldOrders(db, expiryMinutes);

      if (deviceId) {
        for (const o of db.orders) {
          if (o.status === 'PENDING' && o.deviceId === deviceId) {
            o.status = 'EXPIRED';
          }
        }
      }

      const baseAmount = Math.round(parsedAmount * 100) / 100;
      let finalAmount = baseAmount;

      if (uniquePaise) {
        const activeAmounts = new Set(
          db.orders.filter((o) => o.status === 'PENDING').map((o) => o.amount.toFixed(2))
        );
        for (let p = 0; p <= 99; p++) {
          const candidate = Math.round((baseAmount + p / 100) * 100) / 100;
          if (!activeAmounts.has(candidate.toFixed(2))) {
            finalAmount = candidate;
            break;
          }
        }
      }

      const orderId = `FAM_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const createdAtMs = Date.now();
      const expiresAt = new Date(createdAtMs + expiryMinutes * 60 * 1000).toISOString();
      const upiId = getUpiId();
      const merchantName = getMerchantName();
      const cleanNote = String(note || orderId).trim().slice(0, 80);

      const upiParams = new URLSearchParams({
        pa: upiId,
        pn: merchantName,
        am: finalAmount.toFixed(2),
        cu: 'INR',
        tn: cleanNote,
      });

      const created = {
        orderId,
        sessionId: orderId,
        deviceId,
        baseAmount,
        amount: finalAmount,
        upiId,
        merchantName,
        note: cleanNote,
        metadata,
        status: 'PENDING',
        latePayment: false,
        upiLink: `upi://pay?${upiParams.toString()}`,
        createdAt: new Date(createdAtMs).toISOString(),
        expiresAt,
        paidAt: null,
        transactionId: null,
        utr: null,
        sender: null,
        payerVpa: null,
      };

      db.orders.unshift(created);
      if (db.orders.length > 500) {
        db.orders = db.orders.slice(0, 500);
      }
      return created;
    }, dataDir);
    return order;
  }

  // Storefront checkout helper (no API_KEY exposed in browser; builds QR & session from .env UPI_ID)
  router.post('/api/checkout/session', (req, res) => {
    const { amount, orderNumber = '', note = '', uniquePaise = false, deviceId = null } = req.body || {};
    const order = buildOrderSession({
      amount,
      note: note || orderNumber,
      metadata: { orderNumber: String(orderNumber || '').slice(0, 64) },
      uniquePaise: Boolean(uniquePaise),
      deviceId,
    });
    if (!order) {
      return res.status(400).json({ ok: false, error: 'Valid positive amount is required' });
    }
    return res.status(201).json({ ok: true, order });
  });

  // 1. Create a payment order / session (unique paise + FAM_XXXXXXXX session ID)
  router.post('/api/orders', requireApiKey, (req, res) => {
    const order = buildOrderSession(req.body || {});
    if (!order) {
      return res.status(400).json({ ok: false, error: 'Valid positive amount is required' });
    }
    return res.status(201).json({ ok: true, order });
  });

  // 2. Check order / session status (also nudges Gmail poll if pending and poller is stale)
  router.get('/api/orders/:orderId', async (req, res) => {
    const expiryMinutes = getExpiryMinutes();
    let order = readDb(dataDir).orders.find((o) => o.orderId === req.params.orderId);
    if (!order) {
      return res.status(404).json({ ok: false, error: 'Order not found' });
    }

    const lastPollMs = emailPollerState.lastPollAt ? Date.parse(emailPollerState.lastPollAt) : 0;
    if (
      order.status === 'PENDING' &&
      process.env.GMAIL_USER &&
      process.env.GMAIL_APP_PASSWORD &&
      Date.now() - lastPollMs >= 4000
    ) {
      await pollGmailOnce({ expiryMinutes }).catch(() => null);
    }

    const { result: refreshed } = updateDb((db) => {
      expireOldOrders(db, expiryMinutes);
      return db.orders.find((o) => o.orderId === req.params.orderId) || null;
    }, dataDir);
    order = refreshed;
    if (!order) {
      return res.status(404).json({ ok: false, error: 'Order not found' });
    }

    return res.json({
      ok: true,
      orderId: order.orderId,
      sessionId: order.sessionId || order.orderId,
      status: order.status,
      paid: order.status === 'PAID',
      latePayment: Boolean(order.latePayment),
      baseAmount: order.baseAmount ?? order.amount,
      amount: order.amount,
      upiId: order.upiId || getUpiId(),
      merchantName: order.merchantName || getMerchantName(),
      upiLink: order.upiLink || null,
      expiresAt: order.expiresAt || null,
      paidAt: order.paidAt,
      transactionId: order.transactionId,
      utr: order.utr || null,
      sender: order.sender || null,
      payerVpa: order.payerVpa || null,
    });
  });

  // 3. Permanently cancel an unpaid payment session
  router.post('/api/orders/:orderId/cancel', (req, res) => {
    const { result } = updateDb((db) => {
      const order = db.orders.find((o) => o.orderId === req.params.orderId);
      if (!order) return { error: 404 };
      if (order.status === 'PAID') return { error: 400 };

      order.status = 'CANCELLED';
      order.cancelledAt = new Date().toISOString();
      return { order };
    }, dataDir);

    if (result.error === 404) {
      return res.status(404).json({ ok: false, error: 'Order not found' });
    }
    if (result.error === 400) {
      return res.status(400).json({ ok: false, error: 'Order is already paid' });
    }

    const { order } = result;
    return res.json({
      ok: true,
      orderId: order.orderId,
      sessionId: order.sessionId || order.orderId,
      status: 'CANCELLED',
    });
  });

  // 4. List recent orders (protected)
  router.get('/api/orders', requireApiKey, (_req, res) => {
    const { result: orders } = updateDb((db) => {
      expireOldOrders(db, getExpiryMinutes());
      return db.orders.slice(0, 50);
    }, dataDir);
    res.json({ ok: true, orders });
  });

  // 5. MacroDroid / Tasker Android Notification Webhook (+ Luxe Store bridge)
  router.post('/api/webhook/notification', requireApiKey, async (req, res) => {
    const { title = '', text = '', packageName = '' } = req.body || {};

    let parsed = parseFamNotification({ title, text });
    if (!parsed) {
      parsed = await parseWithAI({ title, text });
    }
    if (!parsed) {
      return res.status(200).json({
        ok: true,
        matched: false,
        reason: 'Notification ignored (not an incoming credit)',
      });
    }

    const txId = `TX_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const transaction = {
      txId,
      amount: parsed.amount,
      sender: parsed.sender,
      utr: parsed.utr,
      orderNumber: parsed.orderNumber || null,
      payerVpa: parsed.payerVpa || null,
      packageName,
      raw: parsed.raw,
      receivedAt: new Date().toISOString(),
      matchedOrderId: null,
    };

    const { result: matchedOrder } = updateDb((db) => {
      expireOldOrders(db, getExpiryMinutes());
      const matched = matchOrderForTransaction(db, transaction);
      db.transactions.unshift(transaction);
      return matched;
    }, dataDir);

    const luxeResult = await forwardCreditToLuxeStore({
      amount: parsed.amount,
      utr: parsed.utr,
      sender: parsed.sender,
      payerVpa: parsed.payerVpa,
      orderNumber: parsed.orderNumber,
      title,
      text: parsed.raw,
      packageName: packageName || 'com.fampay.in',
      messageId: txId,
      source: 'famapp_macrodroid',
      fetchImpl,
    });

    if (luxeResult?.ok) {
      updateDb((db) => {
        const row = db.transactions.find((t) => t.txId === txId);
        if (row) row.luxeForwarded = true;
      }, dataDir);
    }

    return res.json({
      ok: true,
      matched: Boolean(matchedOrder),
      latePayment: Boolean(matchedOrder?.latePayment),
      orderId: matchedOrder ? matchedOrder.orderId : null,
      luxeBridge: luxeResult,
      transaction,
    });
  });

  // 6. Trigger an immediate Gmail IMAP poll (also supports cPanel Cron Jobs)
  const handlePollEmail = async (_req, res) => {
    try {
      const result = await pollGmailOnce({ expiryMinutes: getExpiryMinutes() });
      return res.json({ ok: true, ...result, state: emailPollerState });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'IMAP poll failed',
        state: emailPollerState,
      });
    }
  };
  router.get('/api/cron/poll-email', requireApiKey, handlePollEmail);
  router.post('/api/cron/poll-email', requireApiKey, handlePollEmail);

  // 7. List recent received transactions (protected)
  router.get('/api/transactions', requireApiKey, (_req, res) => {
    const db = readDb(dataDir);
    res.json({ ok: true, transactions: db.transactions.slice(0, 50) });
  });

  if (basePath && basePath !== '/') {
    app.use(basePath, router);
  }
  app.use('/', router);

  return app;
}

export function startServer() {
  const PORT = Number(process.env.SERVER_PORT) || Number(process.env.PORT) || 3000;
  const expiryMinutes = Math.max(1, Number(process.env.ORDER_EXPIRY_MINUTES) || 15);
  const app = createGatewayApp();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`FamApp Gateway running on http://0.0.0.0:${PORT}`);
    startEmailPoller({ expiryMinutes });
  });

  return server;
}
