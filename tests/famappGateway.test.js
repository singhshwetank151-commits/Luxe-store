import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseFamNotification } from '../famapp-gateway/src/parser.js';
import { createGatewayApp } from '../famapp-gateway/src/server.js';
import { expireOldOrders, matchOrderForTransaction } from '../famapp-gateway/src/store.js';
import { parseFamAppNotification } from '../src/lib/famappParser.js';

test('parseFamAppNotification extracts amount, sender, and UTR from FamApp credit alert', () => {
  const result = parseFamAppNotification({
    title: 'FamPay',
    text: 'Received ₹1,499.63 from Rahul Kumar via UPI. UTR: 412398765432',
    packageName: 'com.fampay.in',
  });

  assert.ok(result);
  assert.equal(result.isCredit, true);
  assert.equal(result.amount, 1499.63);
  assert.equal(result.sender, 'Rahul Kumar');
  assert.equal(result.utr, '412398765432');
  assert.equal(result.packageName, 'com.fampay.in');
});

test('parseFamAppNotification parses FamApp alerts without a UTR reference', () => {
  const result = parseFamAppNotification({
    title: 'Money Received',
    text: 'Ananya Verma paid you Rs. 499.12 on FamApp',
    packageName: 'com.fampay.in',
  });

  assert.ok(result);
  assert.equal(result.amount, 499.12);
  assert.equal(result.utr, null);
});

test('parseFamAppNotification extracts TS order number and payer VPA when present', () => {
  const result = parseFamAppNotification({
    title: 'UPI Credit',
    text: '₹2,199.45 credited by rahul.k@okicici for TS-20261226-ABCD Ref No: AB12CD34EF',
  });

  assert.ok(result);
  assert.equal(result.amount, 2199.45);
  assert.equal(result.orderNumber, 'TS-20261226-ABCD');
  assert.equal(result.payerVpa, 'rahul.k@okicici');
  assert.equal(result.utr, 'AB12CD34EF');
});

test('parseFamAppNotification ignores debits, payment requests, failures, and OTPs', () => {
  const ignoredCases = [
    { title: 'FamPay', text: 'You sent ₹500 to Rohan via UPI' },
    { title: 'FamPay', text: 'Paid to Amazon Rs. 1,299.00' },
    { title: 'FamPay', text: 'Payment failed for ₹499.12' },
    { title: 'FamPay', text: 'Aarav is requesting ₹200.00 on FamApp' },
    { title: 'FamPay', text: 'Your OTP is 482910. Received request check.' },
    { title: 'FamPay', text: 'Welcome to FamApp!' },
  ];

  for (const payload of ignoredCases) {
    assert.equal(parseFamAppNotification(payload), null, `Expected null for: ${payload.text}`);
  }
});

test('famapp-gateway parser and store handle FAM session matching and late recovery', () => {
  const parsed = parseFamNotification({
    title: 'FamPay Alert',
    text: 'Received ₹999.01 from Kabir for FAM_1A2B3C4D Ref: 998877665544',
  });
  assert.ok(parsed);
  assert.equal(parsed.amount, 999.01);
  assert.equal(parsed.orderNumber, 'FAM_1A2B3C4D');
  assert.equal(parsed.utr, '998877665544');

  const recentExpiredAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const db = {
    orders: [
      {
        orderId: 'FAM_1A2B3C4D',
        amount: 999.01,
        status: 'PENDING',
        createdAt: recentExpiredAt,
      },
    ],
    transactions: [],
  };

  assert.equal(expireOldOrders(db, 5), true);
  assert.equal(db.orders[0].status, 'EXPIRED');

  const matched = matchOrderForTransaction(db, {
    txId: 'TX_TEST1234',
    amount: 999.01,
    raw: parsed.raw,
    receivedAt: new Date().toISOString(),
  });
  assert.ok(matched);
  assert.equal(matched.status, 'PAID');
  assert.equal(matched.latePayment, true);
});

test('famapp-gateway Express routes support dual mount, orders API, webhook & Luxe bridge', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famapp-gw-test-'));
  const prevEnv = {
    API_KEY: process.env.API_KEY,
    UPI_ID: process.env.UPI_ID,
    MERCHANT_NAME: process.env.MERCHANT_NAME,
    LUXE_WEBHOOK_URL: process.env.LUXE_WEBHOOK_URL,
    LUXE_WEBHOOK_SECRET: process.env.LUXE_WEBHOOK_SECRET,
  };

  const bridgeCalls = [];
  process.env.API_KEY = 'unit_test_api_key';
  process.env.UPI_ID = 'test@fam';
  process.env.MERCHANT_NAME = 'LuxeStore';
  process.env.LUXE_WEBHOOK_URL = 'https://example.supabase.co/functions/v1/gateway-free-upi';
  process.env.LUXE_WEBHOOK_SECRET = 'unit_test_luxe_secret';

  const app = createGatewayApp({
    dataDir: tempDir,
    fetchImpl: async (url, opts) => {
      bridgeCalls.push({ url, opts });
      return new Response(JSON.stringify({ status: 'confirmed' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/famapp-gateway`;

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.luxeBridgeConfigured, true);

    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'unit_test_api_key',
      },
      body: JSON.stringify({ amount: 500, uniquePaise: true }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.match(created.order.orderId, /^FAM_[A-F0-9]{8}$/);
    assert.match(created.order.upiLink, /^upi:\/\/pay\?/);

    const webhookRes = await fetch(`${baseUrl}/api/webhook/notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'unit_test_api_key',
      },
      body: JSON.stringify({
        title: 'FamPay',
        text: `Received ₹${created.order.amount.toFixed(2)} from Demo Buyer. UTR: 123456789012`,
      }),
    });
    assert.equal(webhookRes.status, 200);
    const webhookJson = await webhookRes.json();
    assert.equal(webhookJson.matched, true);
    assert.equal(webhookJson.orderId, created.order.orderId);
    assert.equal(webhookJson.luxeBridge.ok, true);
    assert.equal(bridgeCalls.length, 1);
    assert.equal(bridgeCalls[0].opts.headers['x-gateway-free-secret'], 'unit_test_luxe_secret');

    const statusRes = await fetch(`${baseUrl}/api/orders/${created.order.orderId}`);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.status, 'PAID');
    assert.equal(statusJson.paid, true);
    assert.equal(statusJson.utr, '123456789012');
    assert.equal(statusJson.sender, 'Demo Buyer');

    // Public storefront checkout session uses .env UPI_ID without requiring API_KEY in browser
    const checkoutRes = await fetch(`${baseUrl}/api/checkout/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 998.43,
        orderNumber: 'TS-20261226-ABCD',
        uniquePaise: false,
      }),
    });
    assert.equal(checkoutRes.status, 201);
    const checkoutJson = await checkoutRes.json();
    assert.equal(checkoutJson.order.upiId, 'test@fam');
    assert.equal(checkoutJson.order.merchantName, 'LuxeStore');
    assert.equal(checkoutJson.order.amount, 998.43);
    assert.match(checkoutJson.order.upiLink, /pa=test%40fam/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
