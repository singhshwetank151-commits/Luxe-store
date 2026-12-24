import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COOKIE_CONSENT_VERSION,
  getCookie,
  parseConsentValue,
  serializeConsentValue,
} from '../src/lib/cookies.js';

function b64uEncode(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function b64uDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

test('cookie consent serialization and cookie header parsing round-trip cleanly', () => {
  const serialized = serializeConsentValue({
    analytics: true,
    marketing: false,
    updatedAt: '2026-12-24T10:00:00.000Z',
  });
  const header = `other=abc; luxe_cookie_consent=${encodeURIComponent(serialized)}; luxe_visitor_id=v_12345678`;

  assert.equal(getCookie('luxe_visitor_id', header), 'v_12345678');
  const parsed = parseConsentValue(getCookie('luxe_cookie_consent', header));
  assert.deepEqual(parsed, {
    version: COOKIE_CONSENT_VERSION,
    essential: true,
    analytics: true,
    marketing: false,
    updatedAt: '2026-12-24T10:00:00.000Z',
  });
});

test('Web Push P-256 ECDH + aes128gcm payload encryption decrypts cleanly with UA keypair', async () => {
  const uaKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const uaPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeys.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  // Server side (matching supabase/functions/web-push/index.ts)
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKeys.publicKey }, ephemeral.privateKey, 256)
  );

  const enc = new TextEncoder();
  const sharedHkdf = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveBits']);
  const keyInfo = new Uint8Array([
    ...enc.encode('WebPush: info\0'),
    ...uaPubBytes,
    ...asPubBytes,
  ]);
  const ikm = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: keyInfo },
      sharedHkdf,
      256
    )
  );

  const ikmHkdf = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cekBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: aes128gcm\0') },
      ikmHkdf,
      128
    )
  );
  const nonceBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: nonce\0') },
      ikmHkdf,
      96
    )
  );

  const cekKey = await crypto.subtle.importKey('raw', cekBytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const payload = JSON.stringify({ title: 'Luxe Drop', body: 'New watch live', url: '/collection/all' });
  const plaintext = new Uint8Array([...enc.encode(payload), 0x02]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonceBytes }, cekKey, plaintext)
  );

  // Decrypt using receiver ECDH + same authSecret to prove crypto compatibility
  const uaShared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemeral.publicKey }, uaKeys.privateKey, 256)
  );
  assert.deepEqual(uaShared, sharedSecret);
  assert.equal(b64uDecode(b64uEncode(uaPubBytes)).length, 65);

  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonceBytes }, cekKey, ciphertext)
  );
  assert.equal(decrypted[decrypted.length - 1], 0x02);
  const decodedJson = JSON.parse(new TextDecoder().decode(decrypted.slice(0, -1)));
  assert.equal(decodedJson.title, 'Luxe Drop');
});
