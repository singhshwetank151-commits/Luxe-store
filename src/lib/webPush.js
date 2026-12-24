import { getOrCreateVisitorId, detectEnvironment } from './analytics';
import { PUSH_OPTIN_COOKIE_NAME, deleteCookie, setCookie } from './cookies';
import { isSupabaseConfigured, supabase } from './supabase';

export function isChromePushSupported() {
  if (typeof window === 'undefined') return false;
  return (
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    (window.isSecureContext || window.location.hostname === 'localhost')
  );
}

export function getNotificationPermissionState() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getExistingPushSubscription() {
  if (!isChromePushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration?.pushManager) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function registerPushServiceWorker() {
  if (!isChromePushSupported()) {
    throw new Error('Chrome Web Push notifications require HTTPS and a modern browser.');
  }
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  return registration;
}

async function fetchVapidPublicKey() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Notification service is not configured.');
  }
  const { data, error } = await supabase.functions.invoke('web-push', {
    body: { action: 'public_key' },
  });
  if (error || !data?.ok || !data?.publicKey) {
    throw new Error(data?.error || error?.message || 'Unable to load push configuration.');
  }
  return data.publicKey;
}

function readCachedVisitorCity() {
  try {
    const raw = window.sessionStorage.getItem('luxe_geo_v1');
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return String(parsed?.city || '').trim().slice(0, 80);
  } catch {
    return '';
  }
}

export async function enableChromePushNotifications() {
  if (!isChromePushSupported()) {
    return {
      ok: false,
      error: 'Push notifications are not supported in this browser or context.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      error:
        permission === 'denied'
          ? 'Notifications are blocked in Chrome site settings. Click the tune/lock icon beside the address bar to allow them.'
          : 'Notification permission was dismissed.',
    };
  }

  try {
    const registration = await registerPushServiceWorker();
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const vapidPublicKey = await fetchVapidPublicKey();
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const json = subscription.toJSON();
    const endpoint = json?.endpoint || subscription.endpoint || '';
    const p256dh = json?.keys?.p256dh || '';
    const auth = json?.keys?.auth || '';
    if (!endpoint || !p256dh || !auth) {
      return { ok: false, error: 'Browser did not return valid push encryption keys.' };
    }

    const visitorId = getOrCreateVisitorId();
    const env = detectEnvironment();
    const city = readCachedVisitorCity();

    const { data: saved, error: rpcErr } = await supabase.rpc('register_push_subscription', {
      p_visitor_id: visitorId,
      p_endpoint: endpoint,
      p_p256dh: p256dh,
      p_auth: auth,
      p_browser_name: env.browserName || 'Chrome',
      p_os_name: env.osName || '',
      p_city: city || null,
    });

    if (rpcErr || saved === false) {
      return {
        ok: false,
        error: rpcErr?.message || 'Could not save notification subscription.',
      };
    }

    setCookie(PUSH_OPTIN_COOKIE_NAME, '1', { days: 180 });
    return { ok: true, permission: 'granted', endpoint };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to enable Chrome notifications.',
    };
  }
}

export async function disableChromePushNotifications() {
  try {
    const existing = await getExistingPushSubscription();
    const endpoint = existing?.endpoint || '';
    if (existing) {
      await existing.unsubscribe();
    }
    if (endpoint && isSupabaseConfigured && supabase) {
      await supabase.rpc('unregister_push_subscription', { p_endpoint: endpoint });
    }
    deleteCookie(PUSH_OPTIN_COOKIE_NAME);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not unsubscribe notifications.',
    };
  }
}
