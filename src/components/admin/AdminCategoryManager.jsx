import { useMemo, useState } from 'react';
import { Eye, EyeOff, FolderPlus, Layers, SlidersHorizontal, Trash2, X } from 'lucide-react';
import {
  createAdminCategory,
  deleteAdminCategory,
  toggleAdminCategoryActive,
  updateAdminCategoryOptions,
} from '../../lib/adminCatalogActions';
import { parseVariantOptionsInput, slugifyProductName } from '../../lib/security';
import './AdminCategoryManager.css';

const OPTION_PRESETS = [
  { label: 'Clothes (S–XXL)', title: 'Select Size', options: 'S, M, L, XL, XXL' },
  { label: 'Shoes (40/6–44/10)', title: 'Select Size (EU / UK)', options: '40/6, 41/7, 42/8, 43/9, 44/10' },
];

function formatOptionsCsv(rawOptions) {
  if (!Array.isArray(rawOptions)) return '';
  return rawOptions.map((o) => String(o || '').trim()).filter(Boolean).join(', ');
}

export function AdminCategoryManager({
  categories = [],
  products = [],
  webhookByCatId = new Map(),
  onCatalogUpdated,
  onClose,
  setFeedback,
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [displayOrder, setDisplayOrder] = useState('');
  const [description, setDescription] = useState('');
  const [variantLabel, setVariantLabel] = useState('');
  const [variantOptionsText, setVariantOptionsText] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyCategoryId, setBusyCategoryId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [editingOptionsId, setEditingOptionsId] = useState('');
  const [editOptionLabel, setEditOptionLabel] = useState('');
  const [editOptionsText, setEditOptionsText] = useState('');

  const productCounts = useMemo(() => {
    const map = new Map();
    for (const p of Array.isArray(products) ? products : []) {
      if (p?.category_id) {
        map.set(p.category_id, (map.get(p.category_id) || 0) + 1);
      }
    }
    return map;
  }, [products]);

  const sortedCategories = useMemo(() => {
    return [...(Array.isArray(categories) ? categories : [])].sort((a, b) => {
      const orderDiff = (Number(a?.display_order) || 0) - (Number(b?.display_order) || 0);
      if (orderDiff !== 0) return orderDiff;
      return String(a?.name || '').localeCompare(String(b?.name || ''));
    });
  }, [categories]);

  const activeCount = useMemo(
    () => sortedCategories.filter((c) => c?.is_active !== false).length,
    [sortedCategories]
  );

  const previewSlug = useMemo(
    () => slugifyProductName(slug.trim() || name.trim() || 'category-slug'),
    [name, slug]
  );

  const handleCreate = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const res = await createAdminCategory(
        {
          name,
          slug,
          displayOrder,
          description,
          isActive,
          variantLabel,
          variantOptions: variantOptionsText,
        },
        categories
      );
      if (!res.ok) {
        setFeedback?.({ type: 'error', text: res.error || 'Could not create category.' });
        return;
      }
      setName('');
      setSlug('');
      setDisplayOrder('');
      setDescription('');
      setVariantLabel('');
      setVariantOptionsText('');
      setIsActive(true);
      setFeedback?.({
        type: 'success',
        text: `Category "${res.category.name}" created (/${res.category.slug}).`,
      });
      await onCatalogUpdated?.();
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (cat) => {
    if (!cat?.id || busyCategoryId) return;
    setBusyCategoryId(cat.id);
    try {
      const nextActive = cat.is_active === false;
      const res = await toggleAdminCategoryActive(cat.id, nextActive);
      if (!res.ok) {
        setFeedback?.({ type: 'error', text: res.error || 'Could not update category.' });
        return;
      }
      setFeedback?.({
        type: 'success',
        text: `Category "${cat.name}" is now ${nextActive ? 'active' : 'hidden'}.`,
      });
      await onCatalogUpdated?.();
    } finally {
      setBusyCategoryId('');
    }
  };

  const handleConfirmDelete = async (cat) => {
    if (!cat?.id || busyCategoryId) return;
    setBusyCategoryId(cat.id);
    try {
      const res = await deleteAdminCategory(cat.id);
      if (!res.ok) {
        setFeedback?.({ type: 'error', text: res.error || 'Could not delete category.' });
        return;
      }
      setConfirmDeleteId('');
      setFeedback?.({
        type: 'success',
        text: `Deleted category "${cat.name}". Assigned items were uncategorized.`,
      });
      await onCatalogUpdated?.();
    } finally {
      setBusyCategoryId('');
    }
  };

  const handleOpenOptionsEditor = (cat) => {
    setConfirmDeleteId('');
    if (editingOptionsId === cat.id) {
      setEditingOptionsId('');
      return;
    }
    setEditingOptionsId(cat.id);
    setEditOptionLabel(cat.variant_label || '');
    setEditOptionsText(formatOptionsCsv(cat.variant_options));
  };

  const handleSaveCategoryOptions = async (cat) => {
    if (!cat?.id || busyCategoryId) return;
    setBusyCategoryId(cat.id);
    try {
      const res = await updateAdminCategoryOptions(cat.id, {
        variantLabel: editOptionLabel,
        variantOptions: editOptionsText,
      });
      if (!res.ok) {
        setFeedback?.({
          type: 'error',
          text: res.error || 'Could not save category selection options.',
        });
        return;
      }
      const savedCount = Array.isArray(res.category?.variant_options)
        ? res.category.variant_options.length
        : 0;
      setEditingOptionsId('');
      setFeedback?.({
        type: 'success',
        text:
          savedCount > 0
            ? `Updated "${cat.name}" selection options (${res.category.variant_options.join(', ')}).`
            : `Cleared selection options for "${cat.name}".`,
      });
      await onCatalogUpdated?.();
    } finally {
      setBusyCategoryId('');
    }
  };

  return (
    <div className="adm-cat-manager" role="region" aria-label="Manage Categories">
      <div className="adm-cat-manager-head">
        <div>
          <span className="adm-insight-label">Department Taxonomy</span>
          <h3 className="adm-cat-manager-title">
            <Layers size={17} strokeWidth={1.6} />
            <span>Manage categories</span>
          </h3>
          <p className="adm-cat-manager-sub">
            {activeCount} active · {sortedCategories.length} total departments
          </p>
        </div>
        <button
          type="button"
          className="adm-secondary-btn"
          onClick={onClose}
          aria-label="Close category manager"
        >
          <X size={15} strokeWidth={1.6} />
          <span>Close</span>
        </button>
      </div>

      <div className="adm-cat-manager-grid">
        <form className="adm-cat-create-card" onSubmit={handleCreate}>
          <h4 className="adm-cat-section-heading">
            <FolderPlus size={15} strokeWidth={1.6} />
            <span>Create new category</span>
          </h4>

          <div className="adm-cat-form-fields">
            <label className="adm-field">
              <span>Category name *</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={50}
                placeholder="e.g. Gift Set, Cufflinks"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>URL slug (optional)</span>
              <input
                type="text"
                maxLength={64}
                placeholder={previewSlug}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Display order</span>
              <input
                type="number"
                min={0}
                max={999}
                placeholder="Auto"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
              />
            </label>

            <label className="adm-field adm-cat-field-wide">
              <span>Description (optional)</span>
              <input
                type="text"
                maxLength={240}
                placeholder="Short editorial line shown in catalog metadata..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Selection label (optional)</span>
              <input
                type="text"
                maxLength={48}
                placeholder="e.g. Select Size, Select Color"
                value={variantLabel}
                onChange={(e) => setVariantLabel(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Selection options (comma-separated)</span>
              <input
                type="text"
                maxLength={240}
                placeholder="e.g. S, M, L, XL, XXL"
                value={variantOptionsText}
                onChange={(e) => setVariantOptionsText(e.target.value)}
              />
            </label>

            <div className="adm-cat-preset-row adm-cat-field-wide">
              <span className="adm-cat-preset-label">Presets:</span>
              {OPTION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="adm-cat-preset-btn"
                  onClick={() => {
                    setVariantLabel(preset.title);
                    setVariantOptionsText(preset.options);
                  }}
                >
                  {preset.label}
                </button>
              ))}
              {(variantLabel || variantOptionsText) && (
                <button
                  type="button"
                  className="adm-cat-preset-btn"
                  onClick={() => {
                    setVariantLabel('');
                    setVariantOptionsText('');
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <label className="adm-cat-checkbox">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <span>Active immediately for new products &amp; storefront</span>
          </label>

          <div className="adm-cat-create-actions">
            <span className="adm-pill">Slug: /collection/{previewSlug}</span>
            <button type="submit" className="adm-primary-btn" disabled={creating}>
              <FolderPlus size={15} strokeWidth={1.6} />
              <span>{creating ? 'Creating...' : 'Create category'}</span>
            </button>
          </div>
        </form>

        <div className="adm-cat-list-card">
          <h4 className="adm-cat-section-heading">Existing categories</h4>
          {sortedCategories.length === 0 ? (
            <p className="adm-cat-empty">No categories yet. Create your first category on the left.</p>
          ) : (
            <ul className="adm-cat-list">
              {sortedCategories.map((cat) => {
                const count = productCounts.get(cat.id) || 0;
                const webhook = webhookByCatId instanceof Map ? webhookByCatId.get(cat.id) : null;
                const isConfirming = confirmDeleteId === cat.id;
                const isEditingOptions = editingOptionsId === cat.id;
                const isBusy = busyCategoryId === cat.id;
                const active = cat.is_active !== false;
                const configuredOptions = parseVariantOptionsInput(cat.variant_options);

                return (
                  <li
                    key={cat.id}
                    className={`adm-cat-row ${active ? '' : 'is-inactive'}`}
                  >
                    <div className="adm-cat-row-main">
                      <div className="adm-cat-row-titleline">
                        <strong>{cat.name}</strong>
                        <span className={`adm-cat-status-badge ${active ? 'is-active' : 'is-hidden'}`}>
                          {active ? 'Active' : 'Hidden'}
                        </span>
                      </div>
                      <div className="adm-chip-cloud">
                        <span className="adm-pill">/{cat.slug}</span>
                        <span className="adm-pill">Order #{cat.display_order ?? 0}</span>
                        <span className="adm-pill">
                          {count} {count === 1 ? 'product' : 'products'}
                        </span>
                        {configuredOptions.length > 0 && (
                          <span className="adm-pill">
                            {cat.variant_label || 'Options'}: {configuredOptions.join(' · ')}
                          </span>
                        )}
                        {webhook?.is_enabled && webhook?.webhook_url && (
                          <span className="adm-pill">Discord linked</span>
                        )}
                      </div>
                      {cat.description && (
                        <p className="adm-cat-row-desc">{cat.description}</p>
                      )}

                      {isEditingOptions && (
                        <div className="adm-cat-options-editor">
                          <div className="adm-cat-options-grid">
                            <label className="adm-field">
                              <span>Selection label</span>
                              <input
                                type="text"
                                maxLength={48}
                                placeholder="e.g. Select Size"
                                value={editOptionLabel}
                                onChange={(e) => setEditOptionLabel(e.target.value)}
                              />
                            </label>
                            <label className="adm-field">
                              <span>Options (comma-separated, blank = none)</span>
                              <input
                                type="text"
                                maxLength={240}
                                placeholder="S, M, L, XL, XXL"
                                value={editOptionsText}
                                onChange={(e) => setEditOptionsText(e.target.value)}
                              />
                            </label>
                          </div>

                          <div className="adm-cat-preset-row">
                            <span className="adm-cat-preset-label">Presets:</span>
                            {OPTION_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                className="adm-cat-preset-btn"
                                onClick={() => {
                                  setEditOptionLabel(preset.title);
                                  setEditOptionsText(preset.options);
                                }}
                              >
                                {preset.label}
                              </button>
                            ))}
                            <button
                              type="button"
                              className="adm-cat-preset-btn"
                              onClick={() => {
                                setEditOptionLabel('');
                                setEditOptionsText('');
                              }}
                            >
                              Clear
                            </button>
                          </div>

                          <div className="adm-cat-confirm-btns">
                            <button
                              type="button"
                              className="adm-primary-btn adm-cat-btn-sm"
                              disabled={isBusy}
                              onClick={() => handleSaveCategoryOptions(cat)}
                            >
                              {isBusy ? 'Saving...' : 'Save options'}
                            </button>
                            <button
                              type="button"
                              className="adm-secondary-btn adm-cat-btn-sm"
                              disabled={isBusy}
                              onClick={() => setEditingOptionsId('')}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="adm-cat-row-actions">
                      <button
                        type="button"
                        className="adm-secondary-btn adm-cat-btn-sm"
                        disabled={isBusy}
                        onClick={() => handleOpenOptionsEditor(cat)}
                        aria-label={`Adjust selection options for ${cat.name}`}
                      >
                        <SlidersHorizontal size={14} strokeWidth={1.6} />
                        <span>{isEditingOptions ? 'Close options' : 'Options'}</span>
                      </button>

                      <button
                        type="button"
                        className="adm-secondary-btn adm-cat-btn-sm"
                        disabled={isBusy}
                        onClick={() => handleToggleActive(cat)}
                        aria-label={`${active ? 'Hide' : 'Activate'} ${cat.name}`}
                      >
                        {active ? <EyeOff size={14} strokeWidth={1.6} /> : <Eye size={14} strokeWidth={1.6} />}
                        <span>{active ? 'Hide' : 'Activate'}</span>
                      </button>

                      {!isConfirming ? (
                        <button
                          type="button"
                          className="adm-secondary-btn adm-cat-btn-sm adm-cat-btn-danger"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(cat.id)}
                          aria-label={`Delete ${cat.name}`}
                        >
                          <Trash2 size={14} strokeWidth={1.6} />
                          <span>Delete</span>
                        </button>
                      ) : (
                        <div className="adm-cat-confirm-box" role="alert">
                          <span className="adm-cat-confirm-msg">
                            {count > 0
                              ? `${count} product${count === 1 ? '' : 's'} will become uncategorized.`
                              : `Permanently delete "${cat.name}"?`}
                          </span>
                          <div className="adm-cat-confirm-btns">
                            <button
                              type="button"
                              className="adm-primary-btn adm-cat-btn-sm adm-cat-confirm-del"
                              disabled={isBusy}
                              onClick={() => handleConfirmDelete(cat)}
                            >
                              {isBusy ? 'Deleting...' : 'Confirm delete'}
                            </button>
                            <button
                              type="button"
                              className="adm-secondary-btn adm-cat-btn-sm"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId('')}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
