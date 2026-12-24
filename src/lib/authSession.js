// Resilient Supabase Auth session verification & proactive refresh helpers

const TERMINAL_AUTH_CODES = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'invalid_grant',
  'session_not_found',
  'session_expired',
  'user_not_found',
  'user_banned',
]);

export function isTerminalAuthError(err) {
  if (!err || typeof err !== 'object') return false;
  const status = Number(err.status || err.statusCode || 0);
  const code = String(err.code || '').trim().toLowerCase();
  const msg = String(err.message || '').trim().toLowerCase();

  if (TERMINAL_AUTH_CODES.has(code)) return true;
  if (
    /refresh token not found|invalid refresh token|session not found|user from sub claim in jwt does not exist|user is banned|token has been revoked/i.test(
      msg
    )
  ) {
    return true;
  }
  if (status === 401 || status === 403) {
    // Only treat HTTP 401/403 as terminal when not caused by transient network aborts
    return !/network|timeout|fetch|abort/i.test(msg);
  }
  return false;
}

export function isSessionExpiringSoon(session, thresholdSeconds = 120, nowSeconds = null) {
  if (!session || typeof session !== 'object') return true;
  const expiresAt = Number(session.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return false;
  const nowSec = nowSeconds ?? Math.floor(Date.now() / 1000);
  return expiresAt - nowSec <= thresholdSeconds;
}

async function runWithGuard(guardFn, promise, timeoutMs) {
  if (typeof guardFn === 'function') {
    return guardFn(promise, timeoutMs);
  }
  return promise;
}

/**
 * Verifies the active session safely without kicking signed-in shoppers out
 * on transient network hiccups, mobile tab sleep, or expiring JWTs.
 *
 * Returns:
 *  - { status: 'authenticated', session, user }
 *  - { status: 'signed_out', session: null, user: null }
 *  - { status: 'invalid', session: null, user: null }
 */
export async function resolveVerifiedSession(authClient, networkGuard = null) {
  if (!authClient) {
    return { status: 'signed_out', session: null, user: null };
  }

  const { data: sessionData, error: sessionErr } = await authClient.getSession();
  const currentSession = sessionData?.session || null;

  if (sessionErr && isTerminalAuthError(sessionErr)) {
    return { status: 'invalid', session: null, user: null };
  }
  if (!currentSession) {
    return { status: 'signed_out', session: null, user: null };
  }

  // If the short-lived JWT is already expired or within 2 minutes of expiry,
  // refresh silently using the long-lived refresh token BEFORE calling getUser().
  if (isSessionExpiringSoon(currentSession, 120) || !currentSession.user) {
    try {
      const { data: refreshed, error: refreshErr } = await runWithGuard(
        networkGuard,
        authClient.refreshSession(),
        12000
      );
      if (refreshed?.session?.user) {
        return {
          status: 'authenticated',
          session: refreshed.session,
          user: refreshed.session.user,
        };
      }
      if (refreshErr && isTerminalAuthError(refreshErr)) {
        return { status: 'invalid', session: null, user: null };
      }
    } catch {
      // Transient timeout/offline: preserve current session user instead of logging out
    }

    if (currentSession.user) {
      return {
        status: 'authenticated',
        session: currentSession,
        user: currentSession.user,
      };
    }
    return { status: 'signed_out', session: null, user: null };
  }

  // Verify user against Auth server; if access token rejected, try refreshing once.
  try {
    const { data: userData, error: userErr } = await runWithGuard(
      networkGuard,
      authClient.getUser(),
      12000
    );
    if (userData?.user) {
      return {
        status: 'authenticated',
        session: currentSession,
        user: userData.user,
      };
    }
    if (userErr) {
      try {
        const { data: refreshed, error: refreshErr } = await runWithGuard(
          networkGuard,
          authClient.refreshSession(),
          12000
        );
        if (refreshed?.session?.user) {
          return {
            status: 'authenticated',
            session: refreshed.session,
            user: refreshed.session.user,
          };
        }
        if (refreshErr && isTerminalAuthError(refreshErr)) {
          return { status: 'invalid', session: null, user: null };
        }
      } catch {
        // Keep session on transient network failure during refresh
      }

      if (isTerminalAuthError(userErr)) {
        return { status: 'invalid', session: null, user: null };
      }
    }
  } catch {
    // Transient timeout/offline: do NOT log client out
  }

  return {
    status: 'authenticated',
    session: currentSession,
    user: currentSession.user,
  };
}
