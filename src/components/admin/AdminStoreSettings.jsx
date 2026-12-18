import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, QrCode, Send, Upload, Webhook, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  ALLOWED_PROOF_MIME_TYPES,
  MAX_PROOF_FILE_BYTES,
  buildSafeUpiIntentUrl,
  validateDiscordWebhookInput,
  validateStoreSettingsInput,
  withNetworkGuard,
} from '../../lib/security';

function getExt(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function buildInitialWebhookDrafts(categories = [], discordWebhooks = []) {
  const byCategory = new Map(
    (Array.isArray(discordWebhooks) ? discordWebhooks : []).map((row) => [row.category_id, row])
  );
  const next = {};
  for (const cat of categories || []) {
    const existing = byCategory.get(cat.id);
    next[cat.id] = {
      url: existing?.webhook_url || '',
      isEnabled: existing ? existing.is_enabled !== false : true,
      savedUrl: existing?.webhook_url || '',
      savedEnabled: existing ? existing.is_enabled !== false : true,
      lastSentAt: existing?.last_sent_at || null,
      lastStatus: existing?.last_status ?? null,
      lastError: existing?.last_error || null,
    };
  }
  return next;
}

export function AdminStoreSettings({
  settings,
  categories = [],
  discordWebhooks = [],
  onUpdated,
  setFeedback,
}) {
  const [storeName, setStoreName] = useState(settings?.store_name || 'Luxe Store');
  const [upiId, setUpiId] = useState(settings?.upi_id || '');
  const [upiDisplayName, setUpiDisplayName] = useState(
    settings?.upi_display_name || settings?.store_name || 'Luxe Store'
  );
  const [upiQrImageUrl, setUpiQrImageUrl] = useState(settings?.upi_qr_image_url || '');
  const [upiInstructions, setUpiInstructions] = useState(
    settings?.upi_payment_instructions ||
      'Scan the UPI QR code or transfer the exact invoice amount to our verified UPI ID, then submit your 12-digit UTR reference number below.'
  );
  const [previewQrDataUrl, setPreviewQrDataUrl] = useState('');
  const [uploadingQr, setUploadingQr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmUpiChange, setConfirmUpiChange] = useState(false);
  const [webhookDrafts, setWebhookDrafts] = useState(() =>
    buildInitialWebhookDrafts(categories, discordWebhooks)
  );
  const [busyWebhookKey, setBusyWebhookKey] = useState('');
  const [syncProgress, setSyncProgress] = useState('');
  const fileRef = useRef(null);

  useEffect(() => {
    setWebhookDrafts(buildInitialWebhookDrafts(categories, discordWebhooks));
  }, [categories, discordWebhooks]);

  const originalUpiId = String(settings?.upi_id || '').trim();
  const isUpiChanging = upiId.trim() !== originalUpiId;

  const previewIntentUrl = useMemo(() => {
    if (!upiId.trim()) return '';
    return buildSafeUpiIntentUrl({
      upiId: upiId.trim(),
      payeeName: upiDisplayName.trim() || storeName.trim() || 'Luxe Store',
      amount: 14800,
      orderNumber: 'PREVIEW-TEST',
    });
  }, [upiId, upiDisplayName, storeName]);

  useEffect(() => {
    let active = true;
    if (!previewIntentUrl) {
      setPreviewQrDataUrl('');
      return undefined;
    }
    QRCode.toDataURL(previewIntentUrl, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#220306', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setPreviewQrDataUrl(url);
      })
      .catch(() => {
        if (active) setPreviewQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [previewIntentUrl]);

  const handleQrUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !supabase) return;

    if (!ALLOWED_PROOF_MIME_TYPES.includes(file.type)) {
      setFeedback({ type: 'error', text: 'QR image must be a JPEG, PNG, or WebP file.' });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (file.size > MAX_PROOF_FILE_BYTES) {
      setFeedback({ type: 'error', text: 'QR image must be 5 MB or smaller.' });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    setUploadingQr(true);
    try {
      const path = `upi-qr/merchant-qr-${Date.now()}.${getExt(file.type)}`;
      const { error: uploadErr } = await withNetworkGuard(
        supabase.storage.from('store-assets').upload(path, file, {
          contentType: file.type,
          upsert: false,
        }),
        20000
      );
      if (uploadErr) {
        setFeedback({ type: 'error', text: `QR upload failed: ${uploadErr.message}` });
        return;
      }
      const { data: pub } = supabase.storage.from('store-assets').getPublicUrl(path);
      if (pub?.publicUrl) {
        setUpiQrImageUrl(pub.publicUrl);
        setFeedback({ type: 'success', text: 'Custom UPI QR uploaded. Click Save settings to apply.' });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload custom QR.',
      });
    } finally {
      setUploadingQr(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!supabase || saving) return;

    const validated = validateStoreSettingsInput({
      storeName,
      upiId,
      upiDisplayName,
      upiQrImageUrl,
      upiPaymentInstructions: upiInstructions,
    });
    if (!validated.ok) {
      setFeedback({ type: 'error', text: validated.error });
      return;
    }

    // Require explicit second confirmation when changing live payout UPI ID
    if (isUpiChanging && !confirmUpiChange) {
      setConfirmUpiChange(true);
      return;
    }

    setSaving(true);
    try {
      let query;
      if (settings?.id) {
        query = supabase
          .from('store_settings')
          .update(validated.data)
          .eq('id', settings.id);
      } else {
        query = supabase.from('store_settings').insert(validated.data);
      }

      const { error } = await withNetworkGuard(query, 15000);
      if (error) {
        setFeedback({ type: 'error', text: error.message });
        return;
      }

      setConfirmUpiChange(false);
      setFeedback({
        type: 'success',
        text: 'Store & UPI checkout settings saved. Live on /checkout immediately.',
      });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save store settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const updateWebhookField = (categoryId, patch) => {
    setWebhookDrafts((prev) => ({
      ...prev,
      [categoryId]: {
        ...(prev[categoryId] || { url: '', isEnabled: true }),
        ...patch,
      },
    }));
  };

  const persistCategoryWebhook = async (category) => {
    if (!supabase) return { ok: false, error: 'Supabase not configured.' };
    const draft = webhookDrafts[category.id] || { url: '', isEnabled: true };
    const validated = validateDiscordWebhookInput({
      categoryId: category.id,
      webhookUrl: draft.url,
      isEnabled: draft.isEnabled,
    });
    if (!validated.ok) {
      setFeedback({ type: 'error', text: validated.error });
      return { ok: false, error: validated.error };
    }

    if (validated.remove) {
      const { error } = await withNetworkGuard(
        supabase.from('category_discord_webhooks').delete().eq('category_id', category.id),
        15000
      );
      if (error) {
        setFeedback({ type: 'error', text: error.message });
        return { ok: false, error: error.message };
      }
      return { ok: true, removed: true };
    }

    const { error } = await withNetworkGuard(
      supabase.from('category_discord_webhooks').upsert(
        {
          category_id: validated.data.category_id,
          webhook_url: validated.data.webhook_url,
          is_enabled: validated.data.is_enabled,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'category_id' }
      ),
      15000
    );
    if (error) {
      setFeedback({ type: 'error', text: error.message });
      return { ok: false, error: error.message };
    }
    return { ok: true, removed: false };
  };

  const handleSaveWebhook = async (category) => {
    if (busyWebhookKey) return;
    setBusyWebhookKey(`save:${category.id}`);
    try {
      const res = await persistCategoryWebhook(category);
      if (!res.ok) return;
      setFeedback({
        type: 'success',
        text: res.removed
          ? `Removed Discord webhook for ${category.name}.`
          : `Saved Discord webhook for ${category.name}.`,
      });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save Discord webhook.',
      });
    } finally {
      setBusyWebhookKey('');
    }
  };

  const handleTestWebhook = async (category) => {
    if (!supabase || busyWebhookKey) return;
    const draft = webhookDrafts[category.id] || { url: '', isEnabled: true };
    if (!draft.url.trim()) {
      setFeedback({
        type: 'error',
        text: `Paste a Discord webhook URL for ${category.name} first.`,
      });
      return;
    }

    setBusyWebhookKey(`test:${category.id}`);
    try {
      // Save unsaved edits before running the server-side test ping
      if (draft.url.trim() !== (draft.savedUrl || '') || draft.isEnabled !== draft.savedEnabled) {
        const saved = await persistCategoryWebhook(category);
        if (!saved.ok) return;
      }

      const { data, error } = await withNetworkGuard(
        supabase.functions.invoke('discord-webhook-notify', {
          body: { action: 'test_webhook', categoryId: category.id },
        }),
        18000
      );

      if (error || !data?.ok) {
        let msg = data?.error || error?.message || 'Discord webhook test failed.';
        try {
          if (error?.context && typeof error.context.json === 'function') {
            const errJson = await error.context.json();
            if (errJson?.error) msg = errJson.error;
          }
        } catch {
          // Keep existing error message
        }
        setFeedback({ type: 'error', text: msg });
        onUpdated();
        return;
      }

      setFeedback({
        type: 'success',
        text: `Test embed delivered to Discord for ${category.name}.`,
      });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Discord webhook test failed.',
      });
    } finally {
      setBusyWebhookKey('');
    }
  };

  const syncCategoryBatches = async (category) => {
    let offset = 0;
    let totalSent = 0;
    let totalFailed = 0;
    let totalItems = 0;
    let lastErr = null;

    while (true) {
      const { data, error } = await withNetworkGuard(
        supabase.functions.invoke('discord-webhook-notify', {
          body: {
            action: 'sync_category_products',
            categoryId: category.id,
            offset,
            limit: 10,
          },
        }),
        45000
      );

      if (error || !data?.ok) {
        let msg = data?.error || error?.message || `Failed syncing ${category.name}.`;
        try {
          if (error?.context && typeof error.context.json === 'function') {
            const errJson = await error.context.json();
            if (errJson?.error) msg = errJson.error;
          }
        } catch {
          // Keep fallback message
        }
        throw new Error(msg);
      }

      if (data.skipped) break;
      totalItems = data.total ?? totalItems;
      totalSent += Number(data.sentCount || 0);
      totalFailed += Number(data.failedCount || 0);
      if (data.lastError) lastErr = data.lastError;
      setSyncProgress(
        `Uploading ${category.name}: ${Math.min(data.nextOffset || totalSent, totalItems)} / ${totalItems}`
      );
      if (!data.hasMore) break;
      offset = data.nextOffset;
    }

    return { sentCount: totalSent, failedCount: totalFailed, total: totalItems, lastError: lastErr };
  };

  const handleSyncCategory = async (category) => {
    if (!supabase || busyWebhookKey) return;
    setBusyWebhookKey(`sync:${category.id}`);
    setSyncProgress(`Starting ${category.name}...`);
    try {
      const res = await syncCategoryBatches(category);
      if (res.total === 0) {
        setFeedback({ type: 'success', text: `No active products in ${category.name} to post.` });
      } else {
        setFeedback({
          type: res.failedCount > 0 ? 'error' : 'success',
          text: `Posted ${res.sentCount} of ${res.total} ${category.name} items to Discord.${
            res.failedCount > 0 && res.lastError ? ` (${res.lastError})` : ''
          }`,
        });
      }
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed syncing ${category.name}.`,
      });
    } finally {
      setBusyWebhookKey('');
      setSyncProgress('');
    }
  };

  const handleSyncAllCategories = async () => {
    if (!supabase || busyWebhookKey) return;
    const connected = categories.filter((c) => {
      const d = webhookDrafts[c.id];
      return d?.savedUrl && d?.savedEnabled !== false;
    });
    if (connected.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Save and enable at least one category Discord webhook before syncing all items.',
      });
      return;
    }

    setBusyWebhookKey('sync-all');
    let grandSent = 0;
    let grandFailed = 0;
    let firstErr = '';
    try {
      for (const cat of connected) {
        setSyncProgress(`Checking ${cat.name}...`);
        const res = await syncCategoryBatches(cat);
        grandSent += res.sentCount;
        grandFailed += res.failedCount;
        if (!firstErr && res.lastError) firstErr = res.lastError;
      }
      setFeedback({
        type: grandFailed > 0 ? 'error' : 'success',
        text: `Uploaded ${grandSent} items across ${connected.length} Discord category webhooks${
          grandFailed > 0 ? ` (${grandFailed} failed: ${firstErr})` : '.'
        }`,
      });
      onUpdated();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Bulk Discord upload failed.',
      });
    } finally {
      setBusyWebhookKey('');
      setSyncProgress('');
    }
  };

  return (
    <section className="adm-section" aria-label="Store and UPI Settings">
      <div className="adm-settings-grid">
        <form className="adm-panel" onSubmit={handleSave}>
          <div className="adm-panel-head">
            <h2>Direct UPI & store configuration</h2>
          </div>

          <div className="adm-product-form-grid">
            <label className="adm-field">
              <span>Store name</span>
              <input
                type="text"
                required
                maxLength={80}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Merchant UPI ID (VPA)</span>
              <input
                type="text"
                maxLength={96}
                placeholder="yourstore@ibl"
                value={upiId}
                onChange={(e) => {
                  setUpiId(e.target.value);
                  setConfirmUpiChange(false);
                }}
              />
            </label>

            <label className="adm-field adm-full-span">
              <span>UPI payee display name</span>
              <input
                type="text"
                maxLength={60}
                placeholder="TIMESSELLERS"
                value={upiDisplayName}
                onChange={(e) => setUpiDisplayName(e.target.value)}
              />
            </label>

            <div className="adm-field adm-full-span">
              <span>Custom static QR image (optional — leave blank for auto dynamic-amount QR)</span>
              <div className="adm-media-controls">
                <input
                  type="url"
                  maxLength={500}
                  placeholder="Leave blank to auto-generate exact-amount QR per order"
                  value={upiQrImageUrl}
                  onChange={(e) => setUpiQrImageUrl(e.target.value)}
                />
                <div className="adm-media-btns">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="adm-hidden-file"
                    onChange={handleQrUpload}
                  />
                  <button
                    type="button"
                    className="adm-secondary-btn"
                    disabled={uploadingQr}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Upload size={15} strokeWidth={1.5} />
                    <span>{uploadingQr ? 'Uploading...' : 'Upload custom QR'}</span>
                  </button>
                  {upiQrImageUrl && (
                    <button
                      type="button"
                      className="adm-secondary-btn"
                      onClick={() => setUpiQrImageUrl('')}
                    >
                      <X size={15} strokeWidth={1.5} />
                      <span>Use dynamic QR</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <label className="adm-field adm-full-span">
              <span>Checkout payment instructions</span>
              <textarea
                rows={4}
                maxLength={500}
                value={upiInstructions}
                onChange={(e) => setUpiInstructions(e.target.value)}
              />
            </label>
          </div>

          {confirmUpiChange && isUpiChanging && (
            <div className="adm-banner adm-banner-error" role="alert">
              <span>
                Confirm payout UPI change: <strong>{originalUpiId || 'Not set'}</strong> →{' '}
                <strong>{upiId.trim() || 'Cleared'}</strong>. All future customer payments will go to
                this VPA.
              </span>
              <button
                type="button"
                className="adm-secondary-btn"
                onClick={() => setConfirmUpiChange(false)}
              >
                Cancel
              </button>
            </div>
          )}

          <div className="adm-inline-actions">
            <button type="submit" className="adm-primary-btn" disabled={saving || uploadingQr}>
              <Check size={16} strokeWidth={1.5} />
              <span>
                {saving
                  ? 'Saving settings...'
                  : confirmUpiChange && isUpiChanging
                  ? 'Confirm & save new UPI ID'
                  : 'Save settings'}
              </span>
            </button>
          </div>
        </form>

        <aside className="adm-panel adm-qr-preview-card" aria-label="Checkout UPI QR Preview">
          <div className="adm-panel-head">
            <h2>Live checkout QR preview</h2>
            <QrCode size={16} strokeWidth={1.5} />
          </div>

          <div className="adm-qr-box">
            {upiQrImageUrl ? (
              <img src={upiQrImageUrl} alt="Custom merchant UPI QR" className="adm-qr-img" />
            ) : previewQrDataUrl ? (
              <img src={previewQrDataUrl} alt="Dynamic checkout UPI QR preview" className="adm-qr-img" />
            ) : (
              <p className="adm-empty">Enter a valid Merchant UPI ID to preview the scannable QR.</p>
            )}
          </div>

          <div className="adm-qr-meta">
            <div>
              <small>Mode</small>
              <strong>
                {upiQrImageUrl ? 'Custom static QR image' : 'Auto dynamic QR (locks exact order ₹)'}
              </strong>
            </div>
            <div>
              <small>Payee</small>
              <strong>{upiDisplayName || storeName || '—'}</strong>
            </div>
            <div>
              <small>UPI ID</small>
              <strong>{upiId || 'Not configured'}</strong>
            </div>
          </div>
        </aside>
      </div>

      <div className="adm-panel adm-discord-panel">
        <div className="adm-panel-head">
          <div>
            <h2>Discord category webhooks</h2>
            <p className="adm-subtitle">
              Assign a dedicated Discord channel webhook for each category. Uploading or saving an item
              automatically sends a styled product embed to its matching category channel.
            </p>
          </div>
          <div className="adm-inline-actions">
            <button
              type="button"
              className="adm-primary-btn"
              disabled={Boolean(busyWebhookKey)}
              onClick={handleSyncAllCategories}
            >
              <Send size={14} strokeWidth={1.6} />
              <span>
                {busyWebhookKey === 'sync-all'
                  ? syncProgress || 'Uploading all...'
                  : 'Upload all items to Discord'}
              </span>
            </button>
            <Webhook size={18} strokeWidth={1.5} />
          </div>
        </div>

        <div className="adm-discord-list">
          {categories.map((cat) => {
            const draft = webhookDrafts[cat.id] || {
              url: '',
              isEnabled: true,
              lastSentAt: null,
              lastStatus: null,
              lastError: null,
            };
            const isSavingCat = busyWebhookKey === `save:${cat.id}`;
            const isTestingCat = busyWebhookKey === `test:${cat.id}`;
            const hasSavedUrl = Boolean(draft.savedUrl);

            return (
              <div key={cat.id} className="adm-discord-row">
                <div className="adm-discord-row-head">
                  <div className="adm-discord-cat-meta">
                    <strong>{cat.name}</strong>
                    <span className={`adm-pill ${hasSavedUrl ? 'adm-pill-active' : ''}`}>
                      {hasSavedUrl
                        ? draft.savedEnabled
                          ? 'Connected'
                          : 'Paused'
                        : 'Not set'}
                    </span>
                    {draft.lastStatus != null && (
                      <span
                        className={`adm-pill ${
                          draft.lastStatus >= 200 && draft.lastStatus < 300
                            ? 'adm-pill-active'
                            : 'adm-pill-out_of_stock'
                        }`}
                      >
                        {draft.lastStatus >= 200 && draft.lastStatus < 300
                          ? `Last embed HTTP ${draft.lastStatus}`
                          : `Last error HTTP ${draft.lastStatus}`}
                      </span>
                    )}
                  </div>

                  <label className="adm-discord-toggle">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.isEnabled)}
                      onChange={(e) =>
                        updateWebhookField(cat.id, { isEnabled: e.target.checked })
                      }
                    />
                    <span>Auto-post new items</span>
                  </label>
                </div>

                <div className="adm-discord-row-controls">
                  <input
                    type="url"
                    maxLength={300}
                    aria-label={`${cat.name} Discord webhook URL`}
                    placeholder="https://discord.com/api/webhooks/..."
                    value={draft.url}
                    onChange={(e) => updateWebhookField(cat.id, { url: e.target.value })}
                  />
                  <button
                    type="button"
                    className="adm-primary-btn"
                    disabled={Boolean(busyWebhookKey)}
                    onClick={() => handleSaveWebhook(cat)}
                  >
                    <Check size={15} strokeWidth={1.6} />
                    <span>{isSavingCat ? 'Saving...' : 'Save'}</span>
                  </button>
                  <button
                    type="button"
                    className="adm-secondary-btn"
                    disabled={Boolean(busyWebhookKey) || !draft.url.trim()}
                    onClick={() => handleTestWebhook(cat)}
                  >
                    <Send size={14} strokeWidth={1.6} />
                    <span>{isTestingCat ? 'Sending...' : 'Test'}</span>
                  </button>
                  {hasSavedUrl && (
                    <button
                      type="button"
                      className="adm-secondary-btn"
                      disabled={Boolean(busyWebhookKey)}
                      onClick={() => handleSyncCategory(cat)}
                    >
                      <Send size={14} strokeWidth={1.6} />
                      <span>
                        {busyWebhookKey === `sync:${cat.id}`
                          ? syncProgress || 'Uploading...'
                          : 'Post items'}
                      </span>
                    </button>
                  )}
                </div>

                {draft.lastError && (
                  <p className="adm-discord-err">{draft.lastError}</p>
                )}
              </div>
            );
          })}

          {categories.length === 0 && (
            <p className="adm-empty">No catalog categories found.</p>
          )}
        </div>
      </div>
    </section>
  );
}
