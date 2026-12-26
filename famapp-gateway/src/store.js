import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '../data');

export function resolveDbPath(customDir = '') {
  const dir = customDir || process.env.FAMAPP_DATA_DIR || DEFAULT_DATA_DIR;
  return path.join(dir, 'db.json');
}

const DEFAULT_DB = {
  orders: [],
  transactions: [],
  processedEmailIds: [],
};

function ensureDb(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(dbPath)) {
    fs.writeFileSync(dbPath, JSON.stringify(DEFAULT_DB, null, 2));
  }
}

export function readDb(customDir = '') {
  const dbPath = resolveDbPath(customDir);
  ensureDb(dbPath);
  try {
    const raw = fs.readFileSync(dbPath, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
      transactions: Array.isArray(parsed?.transactions) ? parsed.transactions : [],
      processedEmailIds: Array.isArray(parsed?.processedEmailIds) ? parsed.processedEmailIds : [],
    };
  } catch {
    return { ...DEFAULT_DB, orders: [], transactions: [], processedEmailIds: [] };
  }
}

export function writeDb(db, customDir = '') {
  const dbPath = resolveDbPath(customDir);
  ensureDb(dbPath);
  const tmpPath = `${dbPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2));
  fs.renameSync(tmpPath, dbPath);
}

/**
 * Atomically reads the latest db.json, runs a synchronous mutator, and persists it.
 * Prevents slow async IMAP/network calls from overwriting newly added checkout orders.
 */
export function updateDb(mutator, customDir = '') {
  const db = readDb(customDir);
  const result = mutator(db);
  writeDb(db, customDir);
  return { db, result };
}

export function expireOldOrders(db, expiryMinutes = 15) {
  const now = Date.now();
  const cutoff = expiryMinutes * 60 * 1000;
  let changed = false;

  for (const order of db.orders) {
    if (order.status === 'PENDING' && now - new Date(order.createdAt).getTime() > cutoff) {
      order.status = 'EXPIRED';
      changed = true;
    }
  }
  return changed;
}

/**
 * Matches an incoming credit transaction against PENDING orders first,
 * or recently EXPIRED orders (30-minute late-payment recovery window).
 */
export function matchOrderForTransaction(db, transaction) {
  const amt = transaction.amount;
  const rawUpper = (transaction.raw || '').toUpperCase();

  // Priority 1: Direct session/orderId match if UPI note (tn) appeared in alert
  const idMatch = rawUpper.match(/FAM_[A-F0-9]{8}/);
  if (idMatch) {
    const directOrder = db.orders.find(
      (o) =>
        o.orderId === idMatch[0] &&
        (o.status === 'PENDING' || o.status === 'EXPIRED') &&
        Math.abs(o.amount - amt) < 0.01
    );
    if (directOrder) {
      directOrder.latePayment = directOrder.status === 'EXPIRED';
      directOrder.status = 'PAID';
      directOrder.paidAt = transaction.receivedAt;
      directOrder.transactionId = transaction.txId;
      directOrder.utr = transaction.utr || null;
      directOrder.sender = transaction.sender || null;
      directOrder.payerVpa = transaction.payerVpa || null;
      transaction.matchedOrderId = directOrder.orderId;
      return directOrder;
    }
  }

  // Priority 2: Match oldest PENDING order with exact amount
  const pendingOrder = [...db.orders]
    .reverse()
    .find((o) => o.status === 'PENDING' && Math.abs(o.amount - amt) < 0.01);

  if (pendingOrder) {
    pendingOrder.status = 'PAID';
    pendingOrder.paidAt = transaction.receivedAt;
    pendingOrder.transactionId = transaction.txId;
    pendingOrder.utr = transaction.utr || null;
    pendingOrder.sender = transaction.sender || null;
    pendingOrder.payerVpa = transaction.payerVpa || null;
    pendingOrder.latePayment = false;
    transaction.matchedOrderId = pendingOrder.orderId;
    return pendingOrder;
  }

  // Priority 3: Recover recently expired orders within 30 minutes
  const lateCutoff = Date.now() - 30 * 60 * 1000;
  const expiredOrder = db.orders.find(
    (o) =>
      o.status === 'EXPIRED' &&
      Math.abs(o.amount - amt) < 0.01 &&
      new Date(o.createdAt).getTime() >= lateCutoff
  );

  if (expiredOrder) {
    expiredOrder.status = 'PAID';
    expiredOrder.paidAt = transaction.receivedAt;
    expiredOrder.transactionId = transaction.txId;
    expiredOrder.utr = transaction.utr || null;
    expiredOrder.sender = transaction.sender || null;
    expiredOrder.payerVpa = transaction.payerVpa || null;
    expiredOrder.latePayment = true;
    transaction.matchedOrderId = expiredOrder.orderId;
    return expiredOrder;
  }

  return null;
}
