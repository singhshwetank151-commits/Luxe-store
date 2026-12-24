import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSessionExpiringSoon,
  isTerminalAuthError,
  resolveVerifiedSession,
} from '../src/lib/authSession.js';

test('isTerminalAuthError differentiates revoked tokens from transient network errors', () => {
  assert.equal(isTerminalAuthError({ code: 'refresh_token_not_found' }), true);
  assert.equal(isTerminalAuthError({ status: 401, message: 'Invalid Refresh Token' }), true);
  assert.equal(isTerminalAuthError({ message: 'Failed to fetch' }), false);
  assert.equal(isTerminalAuthError({ status: 503, message: 'Service Unavailable' }), false);
  assert.equal(isTerminalAuthError(new Error('Request timed out')), false);
});

test('isSessionExpiringSoon flags near-expiry JWTs accurately', () => {
  const now = 1_700_000_000;
  assert.equal(isSessionExpiringSoon({ expires_at: now + 60 }, 120, now), true);
  assert.equal(isSessionExpiringSoon({ expires_at: now - 30 }, 120, now), true);
  assert.equal(isSessionExpiringSoon({ expires_at: now + 900 }, 120, now), false);
});

test('resolveVerifiedSession refreshes expired JWT silently instead of logging user out', async () => {
  const expiredAt = Math.floor(Date.now() / 1000) - 60;
  let refreshedCalled = false;

  const res = await resolveVerifiedSession({
    async getSession() {
      return {
        data: { session: { expires_at: expiredAt, user: { id: 'u-1', email: 'c@example.com' } } },
        error: null,
      };
    },
    async refreshSession() {
      refreshedCalled = true;
      return {
        data: {
          session: {
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: 'u-1', email: 'c@example.com' },
          },
        },
        error: null,
      };
    },
    async getUser() {
      throw new Error('Should not verify stale JWT before refreshing');
    },
  });

  assert.equal(refreshedCalled, true);
  assert.equal(res.status, 'authenticated');
  assert.equal(res.user.id, 'u-1');
});

test('resolveVerifiedSession preserves signed-in user on transient network timeout', async () => {
  const res = await resolveVerifiedSession({
    async getSession() {
      return {
        data: {
          session: {
            expires_at: Math.floor(Date.now() / 1000) + 1800,
            user: { id: 'u-2', email: 'client@example.com' },
          },
        },
        error: null,
      };
    },
    async getUser() {
      throw new Error('Request timed out');
    },
    async refreshSession() {
      throw new Error('Network unreachable');
    },
  });

  assert.equal(res.status, 'authenticated');
  assert.equal(res.user.id, 'u-2');
});

test('resolveVerifiedSession marks session invalid only on terminal refresh failure', async () => {
  const res = await resolveVerifiedSession({
    async getSession() {
      return {
        data: {
          session: {
            expires_at: Math.floor(Date.now() / 1000) - 10,
            user: { id: 'u-3' },
          },
        },
        error: null,
      };
    },
    async refreshSession() {
      return {
        data: { session: null },
        error: { status: 400, code: 'refresh_token_not_found', message: 'Refresh Token Not Found' },
      };
    },
  });

  assert.equal(res.status, 'invalid');
});
