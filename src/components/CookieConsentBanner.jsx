import { useEffect, useState } from 'react';
import { Bell, BellOff, Check, Cookie, Settings2, ShieldCheck, X } from 'lucide-react';
import {
  OPEN_COOKIE_SETTINGS_EVENT,
  VISITOR_COOKIE_NAME,
  readCookieConsent,
  saveCookieConsent,
  setCookie,
} from '../lib/cookies';
import {
  getOrCreateVisitorId,
  recordCookieConsentToServer,
} from '../lib/analytics';
import {
  disableChromePushNotifications,
  enableChromePushNotifications,
  getExistingPushSubscription,
  getNotificationPermissionState,
  isChromePushSupported,
} from '../lib/webPush';
import './CookieConsentBanner.css';

export function CookieConsentBanner({ hasMobileBottomBar = false }) {
  const [visible, setVisible] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(true);
  const [marketingEnabled, setMarketingEnabled] = useState(true);
  const [pushSupported] = useState(() => isChromePushSupported());
  const [pushPermission, setPushPermission] = useState(() => getNotificationPermissionState());
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState('');

  useEffect(() => {
    const existing = readCookieConsent();
    if (!existing) {
      const timer = window.setTimeout(() => setVisible(true), 1100);
      return () => window.clearTimeout(timer);
    }
    setAnalyticsEnabled(existing.analytics);
    setMarketingEnabled(existing.marketing);
    return undefined;
  }, []);

  useEffect(() => {
    let active = true;
    if (pushSupported) {
      getExistingPushSubscription().then((sub) => {
        if (active) {
          setPushSubscribed(Boolean(sub));
          setPushPermission(getNotificationPermissionState());
        }
      });
    }

    const handleOpenSettings = () => {
      const current = readCookieConsent();
      if (current) {
        setAnalyticsEnabled(current.analytics);
        setMarketingEnabled(current.marketing);
      }
      setCustomizeOpen(true);
      setVisible(true);
      setPushNotice('');
      if (isChromePushSupported()) {
        getExistingPushSubscription().then((sub) => {
          setPushSubscribed(Boolean(sub));
          setPushPermission(getNotificationPermissionState());
        });
      }
    };

    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, handleOpenSettings);
    return () => {
      active = false;
      window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, handleOpenSettings);
    };
  }, [pushSupported]);

  const persistConsent = async (analytics, marketing) => {
    const saved = saveCookieConsent({ analytics, marketing });
    if (saved.analytics) {
      const vid = getOrCreateVisitorId();
      setCookie(VISITOR_COOKIE_NAME, vid, { days: 180 });
    }
    await recordCookieConsentToServer({ analytics: saved.analytics, marketing: saved.marketing });
    setAnalyticsEnabled(saved.analytics);
    setMarketingEnabled(saved.marketing);
    setVisible(false);
    setCustomizeOpen(false);
  };

  const handleTogglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushNotice('');
    try {
      if (pushSubscribed) {
        const res = await disableChromePushNotifications();
        if (res.ok) {
          setPushSubscribed(false);
          setPushNotice('Chrome alerts paused.');
        } else {
          setPushNotice(res.error || 'Could not disable alerts.');
        }
      } else {
        const res = await enableChromePushNotifications();
        setPushPermission(getNotificationPermissionState());
        if (res.ok) {
          setPushSubscribed(true);
          setMarketingEnabled(true);
          setPushNotice('Subscribed! Drop & restock alerts will arrive in Chrome.');
        } else {
          setPushNotice(res.error || 'Could not enable alerts.');
        }
      }
    } finally {
      setPushBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <aside
      className={`luxe-cookie-dock ${customizeOpen ? 'is-expanded' : ''} ${
        hasMobileBottomBar ? 'has-mobile-offset' : ''
      }`}
      role="dialog"
      aria-label="Cookies & Chrome Notification Preferences"
    >
      <div className="luxe-cookie-top">
        <div className="luxe-cookie-title">
          <Cookie size={16} strokeWidth={1.6} />
          <strong>Cookies &amp; Chrome Drop Alerts</strong>
        </div>
        {readCookieConsent() && (
          <button
            type="button"
            className="luxe-cookie-close"
            aria-label="Close privacy preferences"
            onClick={() => setVisible(false)}
          >
            <X size={15} strokeWidth={1.6} />
          </button>
        )}
      </div>

      <p className="luxe-cookie-copy">
        We use essential cookies to protect your bag and checkout, plus optional analytics and
        Chrome drop notifications.
      </p>

      {customizeOpen && (
        <div className="luxe-cookie-prefs">
          <div className="luxe-cookie-pref-row is-locked">
            <div>
              <strong>
                <ShieldCheck size={13} strokeWidth={1.6} /> Essential cookies
              </strong>
              <small>Shopping bag, sign-in security &amp; checkout state (always active).</small>
            </div>
            <span className="luxe-cookie-locked-pill">Required</span>
          </div>

          <label className="luxe-cookie-pref-row">
            <div>
              <strong>Analytics &amp; location cookies</strong>
              <small>Stores session preferences and city availability telemetry.</small>
            </div>
            <input
              type="checkbox"
              checked={analyticsEnabled}
              onChange={(e) => setAnalyticsEnabled(e.target.checked)}
            />
          </label>

          <label className="luxe-cookie-pref-row">
            <div>
              <strong>Personalized departments &amp; drops</strong>
              <small>Remembers your last browsed department &amp; new collection alerts.</small>
            </div>
            <input
              type="checkbox"
              checked={marketingEnabled}
              onChange={(e) => setMarketingEnabled(e.target.checked)}
            />
          </label>

          {pushSupported && (
            <div className="luxe-cookie-push-box">
              <div>
                <strong>
                  {pushSubscribed ? <Bell size={13} strokeWidth={1.6} /> : <BellOff size={13} strokeWidth={1.6} />}
                  <span>Chrome Push Notifications</span>
                </strong>
                <small>
                  {pushSubscribed
                    ? 'Active on this Chrome browser'
                    : pushPermission === 'denied'
                      ? 'Blocked in Chrome site settings'
                      : 'Get instant alerts for new luxury drops & price updates'}
                </small>
              </div>
              <button
                type="button"
                className={`luxe-cookie-push-btn ${pushSubscribed ? 'is-on' : ''}`}
                disabled={pushBusy || pushPermission === 'denied'}
                onClick={handleTogglePush}
              >
                {pushBusy
                  ? 'Working...'
                  : pushSubscribed
                    ? 'Turn off'
                    : 'Enable Chrome alerts'}
              </button>
            </div>
          )}

          {pushNotice && (
            <p className="luxe-cookie-push-note" role="status">
              {pushNotice}
            </p>
          )}
        </div>
      )}

      <div className="luxe-cookie-actions">
        <button
          type="button"
          className="luxe-cookie-btn is-primary"
          onClick={() => persistConsent(true, true)}
        >
          <Check size={14} strokeWidth={1.8} />
          <span>Accept all</span>
        </button>

        {customizeOpen ? (
          <button
            type="button"
            className="luxe-cookie-btn is-secondary"
            onClick={() => persistConsent(analyticsEnabled, marketingEnabled)}
          >
            <span>Save preferences</span>
          </button>
        ) : (
          <button
            type="button"
            className="luxe-cookie-btn is-secondary"
            onClick={() => persistConsent(false, false)}
          >
            <span>Essential only</span>
          </button>
        )}

        <button
          type="button"
          className="luxe-cookie-btn is-ghost"
          onClick={() => setCustomizeOpen((prev) => !prev)}
        >
          <Settings2 size={14} strokeWidth={1.6} />
          <span>{customizeOpen ? 'Less' : 'Customize & Alerts'}</span>
        </button>
      </div>
    </aside>
  );
}
