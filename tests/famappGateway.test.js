import assert from 'node:assert/strict';
import test from 'node:test';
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
