import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Send,
  Settings,
  Smartphone,
  Zap,
} from 'lucide-react';
import { parseFamAppNotification } from '../../lib/famappParser';
import { supabase, supabaseUrl } from '../../lib/supabase';
import './AdminFamappCard.css';

const MACRODROID_BODY_TEMPLATE =
  '{"title":"{not_title}","text":"{notification}","packageName":"com.fampay.in"}';

function formatEventTime(value) {
  if (!value) return 'Just now';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return String(value);
  }
}

export function AdminFamappSettings({ setFeedback }) {
  const [gatewayHealth, setGatewayHealth] = useState(null);
  const [gatewayHealthError, setGatewayHealthError] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [revealSecret, setRevealSecret] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [rotating, setRotating] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const [testTitle, setTestTitle] = useState('FamPay');
  const [testText, setTestText] = useState(
    'Received ₹499.12 from Rahul Kumar via UPI. Ref: 412398765432'
  );
  const [dryRun, setDryRun] = useState(true);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const [events, setEvents] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const webhookUrl = useMemo(() => {
    const base = String(supabaseUrl || '').replace(/\/+$/, '');
    return base ? `${base}/functions/v1/gateway-free-upi` : '';
  }, []);

  const localPreview = useMemo(
    () => parseFamAppNotification({ title: testTitle, text: testText, packageName: 'com.fampay.in' }),
    [testTitle, testText]
  );

  const loadGatewayData = useCallback(async () => {
    if (!supabase) {
      setLoadingConfig(false);
      return;
    }

    setLoadingConfig(true);
    setLoadingEvents(true);

    try {
      const [{ data: cfg, error: cfgErr }, { data: rows, error: evErr }, healthJson] = await Promise.all([
        supabase.rpc('admin_get_famapp_gateway_config'),
        supabase
          .from('payment_webhook_events')
          .select('id, provider, order_id, event_type, processing_status, payload, error_message, received_at')
          .order('received_at', { ascending: false })
          .limit(12),
        fetch('/famapp-gateway/health', { headers: { Accept: 'application/json' } })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ]);

      if (healthJson && healthJson.ok) {
        setGatewayHealth(healthJson);
        setGatewayHealthError('');
      } else {
        setGatewayHealth(null);
        setGatewayHealthError('Live check only runs on luxestore.rz.pe/famapp-gateway');
      }

      if (cfgErr) throw cfgErr;
      if (cfg) {
        setWebhookSecret(cfg.webhook_secret || '');
        setAutoEnabled(cfg.auto_confirm_enabled !== false);
        setUpdatedAt(cfg.updated_at || null);
      }

      if (!evErr && Array.isArray(rows)) {
        setEvents(rows);
      }
    } catch (err) {
      setFeedback?.(`Could not load FamApp gateway config: ${err.message || 'Unknown error'}`);
    } finally {
      setLoadingConfig(false);
      setLoadingEvents(false);
    }
  }, [setFeedback]);

  useEffect(() => {
    loadGatewayData();
  }, [loadGatewayData]);

  const handleCopy = async (key, value) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? '' : prev));
      }, 2200);
    } catch {
      setFeedback?.('Clipboard permission denied. Select and copy the text manually.');
    }
  };

  const handleRotateSecret = async () => {
    if (!supabase || rotating) return;
    if (!confirmRotate) {
      setConfirmRotate(true);
      return;
    }

    setRotating(true);
    try {
      const { data, error } = await supabase.rpc('admin_rotate_famapp_webhook_secret');
      if (error) throw error;
      setWebhookSecret(data?.webhook_secret || '');
      setUpdatedAt(data?.updated_at || new Date().toISOString());
      setConfirmRotate(false);
      setRevealSecret(true);
      setFeedback?.('FamApp webhook secret rotated. Update your MacroDroid header with the new key.');
    } catch (err) {
      setFeedback?.(`Secret rotation failed: ${err.message || 'Unknown error'}`);
    } finally {
      setRotating(false);
    }
  };

  const handleTestWebhook = async (event) => {
    event.preventDefault();
    if (!supabase || testingWebhook) return;

    setTestingWebhook(true);
    setTestResult(null);

    try {
      const { data, error } = await supabase.functions.invoke('gateway-free-upi', {
        body: {
          action: 'admin_test_fam_webhook',
          title: testTitle.trim(),
          text: testText.trim(),
          packageName: 'com.fampay.in',
          dryRun,
        },
      });

      if (error) throw error;
      setTestResult({ ok: true, data });
      if (!dryRun) {
        await loadGatewayData();
      }
      setFeedback?.(
        dryRun
          ? 'FamApp parser dry-run completed cleanly.'
          : 'Live FamApp webhook test executed — check recent webhook events below.'
      );
    } catch (err) {
      const message = err?.message || 'Test invocation failed';
      setTestResult({ ok: false, error: message });
      setFeedback?.(`FamApp test failed: ${message}`);
    } finally {
      setTestingWebhook(false);
    }
  };

  const maskedSecret = webhookSecret
    ? `${webhookSecret.slice(0, 6)}${'•'.repeat(Math.max(8, webhookSecret.length - 10))}${webhookSecret.slice(-4)}`
    : 'Loading...';

  const envPreviewText = useMemo(() => {
    const secretLine = revealSecret ? webhookSecret : maskedSecret;
    return [
      'PORT=3000',
      'BASE_PATH=/famapp-gateway',
      'API_KEY=change-this-to-a-strong-secret-key',
      'UPI_ID=yourname@fam',
      `MERCHANT_NAME=${gatewayHealth?.merchantName || 'LuxeStore'}`,
      'ORDER_EXPIRY_MINUTES=15',
      'GMAIL_USER=yourgmail@gmail.com',
      'GMAIL_APP_PASSWORD=your16digitapppassword',
      'EMAIL_POLL_SECONDS=15',
      'FREEMODEL_API_KEYS=',
      'FREEMODEL_MODELS=claude-haiku-5.5,gpt-6-luna,glm-5.3-flash,deepseek-v4.1-flash-1017',
      `LUXE_WEBHOOK_URL=${webhookUrl}`,
      `LUXE_WEBHOOK_SECRET=${secretLine}`,
    ].join('\n');
  }, [gatewayHealth?.merchantName, webhookUrl, webhookSecret, maskedSecret, revealSecret]);

  const envCopyText = useMemo(() => {
    return [
      'PORT=3000',
      'BASE_PATH=/famapp-gateway',
      'API_KEY=change-this-to-a-strong-secret-key',
      'UPI_ID=yourname@fam',
      `MERCHANT_NAME=${gatewayHealth?.merchantName || 'LuxeStore'}`,
      'ORDER_EXPIRY_MINUTES=15',
      'GMAIL_USER=yourgmail@gmail.com',
      'GMAIL_APP_PASSWORD=your16digitapppassword',
      'EMAIL_POLL_SECONDS=15',
      'FREEMODEL_API_KEYS=',
      'FREEMODEL_MODELS=claude-haiku-5.5,gpt-6-luna,glm-5.3-flash,deepseek-v4.1-flash-1017',
      `LUXE_WEBHOOK_URL=${webhookUrl}`,
      `LUXE_WEBHOOK_SECRET=${webhookSecret}`,
    ].join('\n');
  }, [gatewayHealth?.merchantName, webhookUrl, webhookSecret]);

  return (
    <section
      className="adm-panel adm-famapp-panel"
      style={{ marginTop: 0 }}
      aria-label="FamPay Payment Gateway"
    >
      <div className="adm-panel-head">
        <div>
          <h2>FamPay Payment Gateway (Managed via .env)</h2>
          <p>
            UPI ID, Merchant Name, Gmail IMAP reading, and AI fallback are driven automatically by
            <code>/home/wexdlerv/famapp-gateway/.env</code>. Orders confirm automatically at checkout
            with zero manual UPI ID setup or approval here.
          </p>
        </div>
        <span className="adm-famapp-badge">
          <span className="adm-famapp-dot" aria-hidden="true" />
          <span>{autoEnabled ? 'Auto-Checkout Active' : 'Paused'}</span>
        </span>
      </div>

      <div className="adm-famapp-grid">
        {/* Card 0: Live famapp-gateway Status */}
        <div className="adm-famapp-card" style={{ gridColumn: '1 / -1' }}>
          <div className="adm-famapp-card-head">
            <h3>
              <Activity size={15} strokeWidth={1.6} />
              <span>Live Gateway Health (/famapp-gateway/health)</span>
            </h3>
            <button
              type="button"
              className="adm-secondary-btn"
              onClick={loadGatewayData}
              disabled={loadingEvents}
            >
              <RefreshCw size={14} strokeWidth={1.6} />
              <span>Refresh Status</span>
            </button>
          </div>
          {gatewayHealth ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <span className={`adm-famapp-pill ${gatewayHealth.upiIdConfigured ? 'is-ok' : 'is-warn'}`}>
                UPI ID: {gatewayHealth.upiIdConfigured ? 'Configured in .env' : 'Missing'}
              </span>
              <span className={`adm-famapp-pill ${gatewayHealth.gmailConfigured ? 'is-ok' : 'is-warn'}`}>
                Gmail IMAP: {gatewayHealth.gmailConfigured ? 'Active' : 'Disabled'}
              </span>
              <span className={`adm-famapp-pill ${gatewayHealth.aiConfigured ? 'is-ok' : 'is-warn'}`}>
                AI Fallback: {gatewayHealth.aiConfigured ? 'Active' : 'Off'}
              </span>
              <span className="adm-famapp-pill is-ok">
                Merchant: {gatewayHealth.merchantName || 'FamStore'}
              </span>
            </div>
          ) : (
            <p className="adm-empty" style={{ margin: 0 }}>
              {gatewayHealthError || 'Checking /famapp-gateway/health...'}
            </p>
          )}
        </div>
        {/* Card 1: Endpoint & Secret */}
        <div className="adm-famapp-card">
          <div className="adm-famapp-card-head">
            <h3>
              <KeyRound size={15} strokeWidth={1.6} />
              <span>Webhook Endpoint &amp; Secret</span>
            </h3>
            {updatedAt && (
              <small style={{ color: 'var(--text-muted)', fontSize: '11.5px' }}>
                Updated {formatEventTime(updatedAt)}
              </small>
            )}
          </div>

          <div>
            <span className="adm-section-sublabel" style={{ display: 'block', marginBottom: 6 }}>
              Webhook POST URL
            </span>
            <div className="adm-famapp-copy-row">
              <div className="adm-famapp-mono">{webhookUrl || 'Supabase URL not configured'}</div>
              <button
                type="button"
                className="adm-secondary-btn"
                onClick={() => handleCopy('url', webhookUrl)}
                disabled={!webhookUrl}
              >
                {copiedKey === 'url' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'url' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div>
            <span className="adm-section-sublabel" style={{ display: 'block', marginBottom: 6 }}>
              Header: x-gateway-free-secret
            </span>
            <div className="adm-famapp-copy-row">
              <div className="adm-famapp-mono">
                {loadingConfig ? 'Loading secret...' : revealSecret ? webhookSecret : maskedSecret}
              </div>
              <button
                type="button"
                className="adm-secondary-btn"
                onClick={() => setRevealSecret((v) => !v)}
                disabled={!webhookSecret}
                aria-label={revealSecret ? 'Hide secret' : 'Reveal secret'}
              >
                {revealSecret ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <button
                type="button"
                className="adm-secondary-btn"
                onClick={() => handleCopy('secret', webhookSecret)}
                disabled={!webhookSecret}
              >
                {copiedKey === 'secret' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'secret' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="adm-famapp-actions">
            <button
              type="button"
              className="adm-secondary-btn"
              onClick={handleRotateSecret}
              disabled={rotating || loadingConfig}
            >
              <RefreshCw size={14} strokeWidth={1.6} />
              <span>
                {rotating
                  ? 'Rotating...'
                  : confirmRotate
                    ? 'Click again to confirm rotation'
                    : 'Rotate secret'}
              </span>
            </button>
            {confirmRotate && (
              <button
                type="button"
                className="adm-secondary-btn"
                onClick={() => setConfirmRotate(false)}
              >
                Cancel
              </button>
            )}
          </div>
        </div>

        {/* Card 2: MacroDroid Setup */}
        <div className="adm-famapp-card">
          <div className="adm-famapp-card-head">
            <h3>
              <Smartphone size={15} strokeWidth={1.6} />
              <span>MacroDroid Phone Setup (3 Steps)</span>
            </h3>
            <button
              type="button"
              className="adm-secondary-btn"
              onClick={() => handleCopy('body', MACRODROID_BODY_TEMPLATE)}
            >
              {copiedKey === 'body' ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedKey === 'body' ? 'Copied JSON' : 'Copy JSON body'}</span>
            </button>
          </div>

          <ol className="adm-famapp-steps">
            <li>
              In <strong>MacroDroid</strong>, create a macro with Trigger:{' '}
              <strong>Notification Received</strong> and select <strong>FamApp (FamPay)</strong> (and your
              UPI bank app if different).
            </li>
            <li>
              Add Action: <strong>HTTP Request (POST)</strong> to the Webhook URL above, with Header{' '}
              <code>x-gateway-free-secret</code> set to your secret and{' '}
              <code>Content-Type: application/json</code>.
            </li>
            <li>
              Set Request Body to JSON below, using your <code>@fam</code> UPI ID in Store Settings above.
            </li>
          </ol>

          <pre className="adm-famapp-pre">{MACRODROID_BODY_TEMPLATE}</pre>
        </div>

        {/* Card 3: Interactive Parser & Webhook Test */}
        <form className="adm-famapp-card" onSubmit={handleTestWebhook}>
          <div className="adm-famapp-card-head">
            <h3>
              <Zap size={15} strokeWidth={1.6} />
              <span>Test FamApp Notification Parser</span>
            </h3>
            <span style={{ fontSize: '11.5px', color: localPreview ? '#86efac' : '#fca5a5' }}>
              {localPreview
                ? `Detected Credit: ₹${localPreview.amount.toFixed(2)}`
                : 'Ignored (not a credit alert)'}
            </span>
          </div>

          <label className="adm-field">
            <span>Notification title</span>
            <input
              type="text"
              value={testTitle}
              onChange={(e) => setTestTitle(e.target.value)}
              placeholder="FamPay"
            />
          </label>

          <label className="adm-field">
            <span>Notification text</span>
            <input
              type="text"
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder="Received ₹499.12 from Rahul Kumar..."
            />
          </label>

          <label className="adm-famapp-check">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
            />
            <span>Dry-run only (preview server parsing without confirming a pending order)</span>
          </label>

          <div className="adm-famapp-actions">
            <button
              type="submit"
              className="adm-primary-btn"
              disabled={testingWebhook || !supabase}
            >
              <Send size={14} strokeWidth={1.6} />
              <span>{testingWebhook ? 'Testing...' : dryRun ? 'Run Parser Test' : 'Send Live Test'}</span>
            </button>
          </div>

          {testResult && (
            <div className={`adm-famapp-result ${testResult.ok ? '' : 'is-error'}`}>
              {testResult.ok ? (
                <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>
                  {JSON.stringify(testResult.data, null, 2)}
                </pre>
              ) : (
                <span>{testResult.error}</span>
              )}
            </div>
          )}
        </form>

        {/* Card 4: Recent Webhook Events Feed */}
        <div className="adm-famapp-card">
          <div className="adm-famapp-card-head">
            <h3>
              <Activity size={15} strokeWidth={1.6} />
              <span>Recent Auto-UPI Webhook Events</span>
            </h3>
            <button
              type="button"
              className="adm-secondary-btn"
              onClick={loadGatewayData}
              disabled={loadingEvents}
            >
              <RefreshCw size={14} strokeWidth={1.6} />
              <span>{loadingEvents ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>

          {events.length === 0 ? (
            <p className="adm-empty" style={{ margin: '6px 0 0' }}>
              No auto-UPI webhook events recorded yet. Once MacroDroid receives a FamApp credit
              notification, every match or unmatched amount appears here.
            </p>
          ) : (
            <div className="adm-famapp-feed">
              {events.map((ev) => {
                const isOk =
                  ev.processing_status === 'confirmed' ||
                  ev.processing_status === 'matched' ||
                  ev.processing_status === 'processed' ||
                  ev.event_type === 'bank_credit_confirmed' ||
                  ev.event_type === 'bank_credit_matched';
                return (
                  <div className="adm-famapp-event" key={ev.id}>
                    <div className="adm-famapp-event-top">
                      <strong>
                        {ev.provider} · {ev.event_type}
                      </strong>
                      <span className={`adm-famapp-pill ${isOk ? 'is-ok' : 'is-warn'}`}>
                        {ev.processing_status || 'logged'}
                      </span>
                    </div>
                    <div className="adm-famapp-event-meta">
                      {formatEventTime(ev.received_at)}
                      {ev.order_id ? ` · Order ${ev.order_id.slice(0, 8)}...` : ''}
                      {ev.payload?.amount != null ? ` · ₹${ev.payload.amount}` : ''}
                      {ev.payload?.utr ? ` · Ref ${ev.payload.utr}` : ''}
                      {ev.error_message ? ` · ${ev.error_message}` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Card 5: cPanel / Node.js famapp-gateway .env Generator */}
        <div className="adm-famapp-card" style={{ gridColumn: '1 / -1' }}>
          <div className="adm-famapp-card-head">
            <h3>
              <Settings size={15} strokeWidth={1.6} />
              <span>cPanel / Node.js App (famapp-gateway .env)</span>
            </h3>
            <button
              type="button"
              className="adm-secondary-btn"
              onClick={() => handleCopy('env', envCopyText)}
              disabled={!webhookSecret}
            >
              {copiedKey === 'env' ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedKey === 'env' ? 'Copied .env' : 'Copy Complete .env'}</span>
            </button>
          </div>

          <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--text-secondary)' }}>
            Supports the full <strong>famapp-gateway</strong> Node.js server (Gmail{' '}
            <code>INBOX</code> + <code>[Gmail]/Spam</code> IMAP poller, <code>freemodel.in</code> AI
            fallback, MacroDroid webhook at{' '}
            <code>https://luxestore.rz.pe/famapp-gateway/api/webhook/notification</code>, and instant
            bridging into Luxe Store checkout).
          </p>

          <pre className="adm-famapp-pre">{envPreviewText}</pre>
        </div>
      </div>
    </section>
  );
}
