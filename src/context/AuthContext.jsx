import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase, supabaseKey, supabaseUrl } from '../lib/supabase';
import { AuthContext } from './storeHooks';
import {
  ALLOWED_FINISH_OPTIONS,
  normalizePhoneDigits,
  validateProfileInput,
  withNetworkGuard,
} from '../lib/security';

function buildUserState(authUser, profileRow, roleRow) {
  if (!authUser) return null;

  const meta = authUser.user_metadata || {};
  const appMeta = authUser.app_metadata || {};
  const rawPhone =
    profileRow?.phone && !String(profileRow.phone).startsWith('user-')
      ? profileRow.phone
      : authUser.phone || meta.phone || '';

  const rawName =
    profileRow?.full_name && profileRow.full_name !== 'Valued Client'
      ? profileRow.full_name
      : meta.full_name || meta.name || '';

  // Authoritative identity email comes from Supabase Auth, not mutable client metadata
  const email = authUser.email || profileRow?.email || '';
  const address = meta.address || '';
  const city = meta.city || '';
  const postalCode = meta.postal_code || '';
  const country = meta.country || '';
  const preferredFinish = ALLOWED_FINISH_OPTIONS.includes(meta.preferred_finish)
    ? meta.preferred_finish
    : ALLOWED_FINISH_OPTIONS[0];

  const hasValidPhone = normalizePhoneDigits(rawPhone).length >= 7;
  const hasAddress = Boolean(address && city && postalCode && country);
  const profileComplete = Boolean(rawName.trim().length >= 2 && hasValidPhone && email && hasAddress);
  const role = roleRow?.role || 'customer';
  const isAdmin = role === 'admin' || role === 'super_admin';

  return {
    id: authUser.id,
    provider: appMeta.provider || 'google',
    email,
    fullName: rawName,
    phone: rawPhone,
    address,
    city,
    postalCode,
    country,
    preferredFinish,
    avatarUrl: profileRow?.avatar_url || meta.avatar_url || meta.picture || '',
    profileComplete,
    role,
    isAdmin,
  };
}

function isExplicitInvalidSessionError(err) {
  if (!err) return false;
  const status = Number(err.status || err.statusCode || 0);
  if (status === 401 || status === 403) return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('invalid jwt') ||
    msg.includes('jwt expired') ||
    msg.includes('bad_jwt') ||
    msg.includes('session not found') ||
    msg.includes('session_not_found') ||
    msg.includes('user from sub claim in jwt does not exist') ||
    msg.includes('refresh_token_not_found') ||
    msg.includes('invalid token')
  );
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);
  const identityEpochRef = useRef(0);
  const hydrationSeqRef = useRef(0);
  const activeSessionUserIdRef = useRef(null);

  const hydrateUser = useCallback(async (authUser, expectedIdentityEpoch = null) => {
    if (!authUser || !supabase) {
      identityEpochRef.current += 1;
      hydrationSeqRef.current += 1;
      activeSessionUserIdRef.current = null;
      setUser(null);
      setAuthLoading(false);
      return null;
    }

    const epoch = expectedIdentityEpoch ?? identityEpochRef.current;
    const seq = ++hydrationSeqRef.current;
    activeSessionUserIdRef.current = authUser.id;

    const [
      { data: profileRow },
      { data: rolesRows, error: rolesErr },
      { data: isAdminFlag, error: isAdminErr },
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, phone, email, avatar_url, is_restricted')
        .eq('id', authUser.id)
        .maybeSingle(),
      supabase.from('user_roles').select('role').eq('user_id', authUser.id),
      supabase.rpc('is_admin', { check_user_id: authUser.id }),
    ]);

    // Discard stale hydration if identity epoch changed, user switched, or a newer hydration ran
    if (
      epoch !== identityEpochRef.current ||
      seq !== hydrationSeqRef.current ||
      activeSessionUserIdRef.current !== authUser.id
    ) {
      return null;
    }

    const roleLookupFailed = Boolean(rolesErr || isAdminErr);
    const rolesList = !roleLookupFailed && Array.isArray(rolesRows) ? rolesRows.map((r) => r.role) : [];
    const elevatedRole = rolesList.includes('super_admin')
      ? 'super_admin'
      : rolesList.includes('admin')
      ? 'admin'
      : 'customer';

    const resolvedRole = !roleLookupFailed && isAdminFlag === true ? elevatedRole : 'customer';
    const mapped = buildUserState(authUser, profileRow, { role: resolvedRole });
    if (roleLookupFailed && mapped) {
      mapped.roleLookupFailed = true;
      mapped.roleLookupError = rolesErr?.message || isAdminErr?.message || 'Role lookup failed.';
    }
    setUser(mapped);
    setAuthLoading(false);
    return mapped;
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      return undefined;
    }

    let active = true;

    const verifySession = async () => {
      const startEpoch = identityEpochRef.current;
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!active || startEpoch !== identityEpochRef.current) return;
        if (!session) {
          activeSessionUserIdRef.current = null;
          setUser(null);
          setAuthLoading(false);
          return;
        }

        if (activeSessionUserIdRef.current !== session.user.id) {
          identityEpochRef.current += 1;
          activeSessionUserIdRef.current = session.user.id;
        }
        const verifiedEpoch = identityEpochRef.current;

        const {
          data: { user: verifiedUser },
          error: userErr,
        } = await withNetworkGuard(supabase.auth.getUser(), 12000);

        if (!active || verifiedEpoch !== identityEpochRef.current) return;
        if (userErr || !verifiedUser) {
          if (isExplicitInvalidSessionError(userErr) || (!userErr && !verifiedUser)) {
            identityEpochRef.current += 1;
            activeSessionUserIdRef.current = null;
            await supabase.auth.signOut({ scope: 'local' });
            setUser(null);
          }
          setAuthLoading(false);
          return;
        }

        await hydrateUser(verifiedUser, verifiedEpoch);
      } catch (err) {
        if (!active || startEpoch !== identityEpochRef.current) return;
        if (isExplicitInvalidSessionError(err)) {
          identityEpochRef.current += 1;
          activeSessionUserIdRef.current = null;
          setUser(null);
        }
        setAuthLoading(false);
      }
    };

    verifySession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (session?.user) {
        const isSameUser = activeSessionUserIdRef.current === session.user.id;
        if (!isSameUser) {
          identityEpochRef.current += 1;
          activeSessionUserIdRef.current = session.user.id;
        }
        const eventEpoch = identityEpochRef.current;

        // Establish basic authenticated customer state immediately on completed sign-in without blocking on getUser()
        if (event === 'SIGNED_IN') {
          setUser((prev) =>
            prev && prev.id === session.user.id
              ? prev
              : buildUserState(session.user, null, { role: 'customer' })
          );
          setAuthLoading(false);
        }

        hydrateUser(session.user, eventEpoch).catch(() => {
          if (!active || eventEpoch !== identityEpochRef.current) return;
          setAuthLoading(false);
        });
      } else {
        identityEpochRef.current += 1;
        hydrationSeqRef.current += 1;
        activeSessionUserIdRef.current = null;
        setUser(null);
        setAuthLoading(false);
      }
    });

    return () => {
      active = false;
      identityEpochRef.current += 1;
      subscription.unsubscribe();
    };
  }, [hydrateUser]);

  const signInWithGoogle = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) {
      return { ok: false, error: 'Supabase is not configured.' };
    }

    try {
      const settingsRes = await withNetworkGuard(
        fetch(`${supabaseUrl}/auth/v1/settings`, {
          headers: { apikey: supabaseKey },
        }),
        10000
      );
      if (settingsRes.ok) {
        const settings = await settingsRes.json();
        if (!settings?.external?.google) {
          return {
            ok: false,
            providerNotEnabled: true,
            error:
              'Google OAuth is wired via Supabase, but the Google provider is currently disabled on your Supabase project.',
          };
        }
      }

      const { error } = await withNetworkGuard(
        supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: `${window.location.origin}/account`,
            queryParams: {
              access_type: 'offline',
              prompt: 'select_account',
            },
          },
        }),
        12000
      );

      if (error) {
        return { ok: false, error: error.message };
      }

      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to start Google sign-in.',
      };
    }
  }, []);

  const saveProfile = useCallback(
    async (profileData) => {
      if (!user || !supabase) return { ok: false, error: 'No active session.' };

      const validated = validateProfileInput(profileData, user.email);
      if (!validated.ok) {
        return { ok: false, error: validated.error };
      }

      const { fullName, email, phone, address, city, postalCode, country, preferredFinish } =
        validated.data;

      const startEpoch = identityEpochRef.current;
      const expectedUserId = user.id;

      try {
        const { data: authUpdated, error: authErr } = await withNetworkGuard(
          supabase.auth.updateUser({
            data: {
              full_name: fullName,
              phone,
              address,
              city,
              postal_code: postalCode,
              country,
              preferred_finish: preferredFinish,
              profile_complete: true,
            },
          }),
          15000
        );
        if (authErr) {
          return { ok: false, error: authErr.message };
        }

        if (startEpoch !== identityEpochRef.current || activeSessionUserIdRef.current !== expectedUserId) {
          return { ok: false, error: 'Session changed while saving profile.' };
        }

        const { error: profileErr } = await withNetworkGuard(
          supabase.from('profiles').upsert({
            id: expectedUserId,
            full_name: fullName,
            phone,
            email,
          }),
          15000
        );
        if (profileErr) {
          return { ok: false, error: profileErr.message };
        }

        if (startEpoch !== identityEpochRef.current || activeSessionUserIdRef.current !== expectedUserId) {
          return { ok: false, error: 'Session changed while saving profile.' };
        }

        const refreshed = await hydrateUser(authUpdated.user, startEpoch);
        if (!refreshed) {
          return { ok: false, error: 'Session changed while refreshing profile.' };
        }
        return { ok: true, user: refreshed };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not save profile changes.',
        };
      }
    },
    [user, hydrateUser]
  );

  const signInWithAdminPassword = useCallback(
    async (email, password) => {
      if (!isSupabaseConfigured || !supabase) {
        return { ok: false, error: 'Supabase is not configured.' };
      }
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !password) {
        return { ok: false, error: 'Admin email and password are required.' };
      }

      try {
        const { data, error } = await withNetworkGuard(
          supabase.auth.signInWithPassword({
            email: cleanEmail,
            password,
          }),
          15000
        );
        if (error || !data?.user) {
          return { ok: false, error: error?.message || 'Invalid admin credentials.' };
        }
        const loginEpoch = ++identityEpochRef.current;
        activeSessionUserIdRef.current = data.user.id;
        const hydrated = await hydrateUser(data.user, loginEpoch);
        if (loginEpoch !== identityEpochRef.current || activeSessionUserIdRef.current !== data.user.id) {
          return {
            ok: false,
            error: 'Sign-in was superseded by another session update. Please try again.',
          };
        }
        if (!hydrated) {
          return {
            ok: false,
            error: 'Session update superseded privilege check. Please try signing in again.',
          };
        }
        if (hydrated.roleLookupFailed) {
          return {
            ok: false,
            error: 'Unable to verify administrator privileges right now. Please try again.',
          };
        }
        if (hydrated.isAdmin !== true) {
          identityEpochRef.current += 1;
          activeSessionUserIdRef.current = null;
          const { error: signOutErr } = await supabase.auth.signOut().catch((e) => ({ error: e }));
          if (signOutErr) {
            await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
          }
          setUser(null);
          return { ok: false, error: 'Access denied: Administrator privileges required.' };
        }
        return { ok: true, user: hydrated };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to sign in right now.',
        };
      }
    },
    [hydrateUser]
  );

  const deleteOwnAccount = useCallback(async () => {
    if (!user || !supabase) {
      return { ok: false, error: 'No active session.' };
    }
    try {
      const { data, error } = await withNetworkGuard(
        supabase.functions.invoke('delete-account', { method: 'POST' }),
        15000
      );
      if (error || !data?.ok) {
        return {
          ok: false,
          error: data?.error || error?.message || 'Could not delete account.',
        };
      }
      try {
        window.localStorage.removeItem(`luxe_store_cart_v1:${user.id}`);
      } catch {
        // Ignore storage restrictions
      }
      identityEpochRef.current += 1;
      activeSessionUserIdRef.current = null;
      await supabase.auth.signOut({ scope: 'local' });
      setUser(null);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not delete account.',
      };
    }
  }, [user]);

  const signOut = useCallback(async () => {
    identityEpochRef.current += 1;
    hydrationSeqRef.current += 1;
    activeSessionUserIdRef.current = null;
    if (supabase) {
      const { error } = await supabase.auth.signOut().catch((err) => ({ error: err }));
      if (error) {
        const { error: localErr } = await supabase.auth
          .signOut({ scope: 'local' })
          .catch((err) => ({ error: err }));
        if (localErr) {
          return { ok: false, error: localErr.message || 'Unable to clear session.' };
        }
      }
    }
    setUser(null);
    return { ok: true };
  }, []);

  const isAuthenticated = Boolean(user);
  const isAdmin = Boolean(user?.isAdmin);
  const needsOnboarding = Boolean(user && !user.profileComplete);

  const value = useMemo(
    () => ({
      user,
      authLoading,
      isAuthenticated,
      isAdmin,
      needsOnboarding,
      signInWithGoogle,
      signInWithAdminPassword,
      saveProfile,
      deleteOwnAccount,
      signOut,
    }),
    [
      user,
      authLoading,
      isAuthenticated,
      isAdmin,
      needsOnboarding,
      signInWithGoogle,
      signInWithAdminPassword,
      saveProfile,
      deleteOwnAccount,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
