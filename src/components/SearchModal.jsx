import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Clock,
  Layers,
  Plus,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  FALLBACK_WATCH_IMAGE,
  extractBrandOptions,
  extractCategorySummaries,
  getDefaultVariant,
} from '../data/catalog';
import {
  MAX_SEARCH_QUERY_LENGTH,
  clearRecentSearches,
  readRecentSearches,
  sanitizeSearchQuery,
  saveRecentSearch,
  searchCatalogProducts,
} from '../lib/search';
import { trackJourneyEvent } from '../lib/analytics';
import { useCart, useCatalog, useRouter } from '../context/storeHooks';
import './SearchModal.css';

const PREVIEW_LIMIT = 10;

function handleThumbError(e) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_WATCH_IMAGE;
}

export function SearchModal({ isOpen, onClose, initialQuery = '', returnFocusRef = null }) {
  const { products, loading } = useCatalog();
  const { addToCart, items } = useCart();
  const { navigate } = useRouter();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [recentSearches, setRecentSearches] = useState([]);
  const [justAddedId, setJustAddedId] = useState(null);

  const inputRef = useRef(null);
  const addedTimerRef = useRef(null);
  const wasOpenRef = useRef(false);

  const cartQtyById = useMemo(() => {
    const map = new Map();
    for (const entry of items) {
      map.set(entry.productId, (map.get(entry.productId) || 0) + entry.quantity);
    }
    return map;
  }, [items]);

  const categories = useMemo(() => extractCategorySummaries(products), [products]);
  const topBrands = useMemo(
    () => extractBrandOptions(products, 'All').filter((b) => b !== 'All').slice(0, 8),
    [products]
  );

  const cleanQuery = useMemo(() => sanitizeSearchQuery(query), [query]);

  const allMatches = useMemo(() => {
    if (!cleanQuery) return [];
    return searchCatalogProducts(products, cleanQuery);
  }, [products, cleanQuery]);

  const previewMatches = useMemo(
    () => allMatches.slice(0, PREVIEW_LIMIT),
    [allMatches]
  );

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setQuery(sanitizeSearchQuery(initialQuery));
      setActiveIndex(-1);
      setRecentSearches(readRecentSearches());
      const focusTimer = window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 25);
      wasOpenRef.current = true;
      return () => window.clearTimeout(focusTimer);
    }
    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      if (returnFocusRef?.current && typeof returnFocusRef.current.focus === 'function') {
        returnFocusRef.current.focus();
      }
    }
    return undefined;
  }, [isOpen, initialQuery, returnFocusRef]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(
    () => () => {
      if (addedTimerRef.current) {
        window.clearTimeout(addedTimerRef.current);
      }
    },
    []
  );

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  const openProduct = useCallback(
    (product) => {
      if (!product) return;
      if (cleanQuery.length >= 2) {
        setRecentSearches(saveRecentSearch(cleanQuery));
        trackJourneyEvent(
          'search_select',
          `Search open: ${product.title}`,
          `search:open:${product.id}`,
          { query: cleanQuery, product_id: product.id },
          1500
        );
      }
      onClose();
      navigate(`/product/${encodeURIComponent(product.id)}`);
    },
    [cleanQuery, navigate, onClose]
  );

  const openAllInCollection = useCallback(() => {
    if (!cleanQuery) {
      onClose();
      navigate('/collection/all');
      return;
    }
    setRecentSearches(saveRecentSearch(cleanQuery));
    trackJourneyEvent(
      'search_submit',
      `Search: ${cleanQuery}`,
      `search:submit:${cleanQuery.toLowerCase()}`,
      { query: cleanQuery, results: allMatches.length },
      2000
    );
    onClose();
    navigate(`/collection/all?q=${encodeURIComponent(cleanQuery)}`);
  }, [cleanQuery, allMatches.length, navigate, onClose]);

  const openCategory = useCallback(
    (slug) => {
      onClose();
      navigate(`/collection/${encodeURIComponent(slug)}`);
    },
    [navigate, onClose]
  );

  const handleQuickAdd = useCallback(
    (e, product) => {
      e.stopPropagation();
      const variant = getDefaultVariant(product);
      if (variant?.available === false) return;
      const res = addToCart(product.id, variant?.id || product.sku);
      if (res?.ok !== false) {
        setJustAddedId(product.id);
        if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
        addedTimerRef.current = window.setTimeout(() => setJustAddedId(null), 1100);
      }
    },
    [addToCart]
  );

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      if (previewMatches.length === 0) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % previewMatches.length);
      return;
    }
    if (e.key === 'ArrowUp') {
      if (previewMatches.length === 0) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? previewMatches.length - 1 : prev - 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && previewMatches[activeIndex]) {
        openProduct(previewMatches[activeIndex]);
      } else if (cleanQuery) {
        openAllInCollection();
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="luxe-search-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        id="luxe-search-dialog"
        className="luxe-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Search store catalog"
        onKeyDown={handleKeyDown}
      >
        <div className="luxe-search-bar">
          <Search size={18} strokeWidth={1.5} className="luxe-search-bar-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="luxe-search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(-1);
            }}
            placeholder="Search watches, perfumes, purses, brands, SKU..."
            aria-label="Search catalog by item name, brand, category, or SKU"
            maxLength={MAX_SEARCH_QUERY_LENGTH}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="luxe-search-clear-btn"
              aria-label="Clear search query"
              onClick={() => {
                setQuery('');
                setActiveIndex(-1);
                inputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="luxe-search-close-btn"
            aria-label="Close search"
            onClick={handleClose}
          >
            <X size={17} strokeWidth={1.5} />
          </button>
        </div>

        <div className="luxe-search-body">
          {!cleanQuery ? (
            <div className="luxe-search-discovery">
              {recentSearches.length > 0 && (
                <section className="luxe-search-section" aria-label="Recent searches">
                  <div className="luxe-search-section-head">
                    <span className="luxe-search-section-title">
                      <Clock size={13} strokeWidth={1.5} />
                      Recent searches
                    </span>
                    <button
                      type="button"
                      className="luxe-search-link-btn"
                      onClick={() => setRecentSearches(clearRecentSearches())}
                    >
                      Clear history
                    </button>
                  </div>
                  <div className="luxe-search-chip-row">
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        className="luxe-search-chip"
                        onClick={() => {
                          setQuery(term);
                          setActiveIndex(-1);
                        }}
                      >
                        <Search size={12} strokeWidth={1.5} />
                        <span>{term}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {categories.length > 0 && (
                <section className="luxe-search-section" aria-label="Browse departments">
                  <div className="luxe-search-section-head">
                    <span className="luxe-search-section-title">
                      <Layers size={13} strokeWidth={1.5} />
                      Departments
                    </span>
                    <button
                      type="button"
                      className="luxe-search-link-btn"
                      onClick={() => {
                        onClose();
                        navigate('/categories');
                      }}
                    >
                      All categories
                    </button>
                  </div>
                  <div className="luxe-search-chip-row">
                    {categories.map((cat) => (
                      <button
                        key={cat.slug}
                        type="button"
                        className="luxe-search-chip"
                        onClick={() => openCategory(cat.slug)}
                      >
                        <span>{cat.name}</span>
                        <span className="luxe-search-chip-count">{cat.count}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {topBrands.length > 0 && (
                <section className="luxe-search-section" aria-label="Popular brands">
                  <div className="luxe-search-section-head">
                    <span className="luxe-search-section-title">
                      <Tag size={13} strokeWidth={1.5} />
                      Popular brands
                    </span>
                  </div>
                  <div className="luxe-search-chip-row">
                    {topBrands.map((brand) => (
                      <button
                        key={brand}
                        type="button"
                        className="luxe-search-chip"
                        onClick={() => {
                          setQuery(brand);
                          setActiveIndex(-1);
                        }}
                      >
                        <span>{brand}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : loading && products.length === 0 ? (
            <div className="luxe-search-empty" role="status">
              <p>Loading catalog items...</p>
            </div>
          ) : allMatches.length === 0 ? (
            <div className="luxe-search-empty" role="status">
              <p className="luxe-search-empty-title">
                No items found for &ldquo;{cleanQuery}&rdquo;
              </p>
              <p className="luxe-search-empty-copy">
                Try searching by brand, department (e.g. watches, perfumes, purses), or SKU.
              </p>
              <div className="luxe-search-empty-actions">
                <button
                  type="button"
                  className="luxe-search-secondary-btn"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                >
                  Clear search
                </button>
                <button
                  type="button"
                  className="luxe-search-primary-btn"
                  onClick={() => {
                    onClose();
                    navigate('/categories');
                  }}
                >
                  Browse categories
                </button>
              </div>
            </div>
          ) : (
            <div className="luxe-search-results-wrap">
              <div className="luxe-search-results-head">
                <span className="luxe-search-results-count">
                  {allMatches.length === 1
                    ? '1 matching item'
                    : `${allMatches.length} matching items`}
                </span>
                <button
                  type="button"
                  className="luxe-search-viewall-btn"
                  onClick={openAllInCollection}
                >
                  <span>
                    {allMatches.length > PREVIEW_LIMIT
                      ? `View all ${allMatches.length} in collection`
                      : 'Open in collection'}
                  </span>
                  <ArrowUpRight size={14} strokeWidth={1.5} />
                </button>
              </div>

              <ul className="luxe-search-list" role="listbox" aria-label="Matching products">
                {previewMatches.map((product, idx) => {
                  const defaultVariant = getDefaultVariant(product);
                  const isAvailable = defaultVariant?.available !== false;
                  const qtyInBag = cartQtyById.get(product.id) || 0;
                  const isAdded = justAddedId === product.id;

                  return (
                    <li
                      key={product.id}
                      role="option"
                      aria-selected={idx === activeIndex}
                      className={`luxe-search-item ${idx === activeIndex ? 'is-highlighted' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => openProduct(product)}
                    >
                      <div className="luxe-search-thumb-wrap">
                        <img
                          src={product.image || FALLBACK_WATCH_IMAGE}
                          alt=""
                          className="luxe-search-thumb"
                          loading="lazy"
                          onError={handleThumbError}
                        />
                      </div>

                      <div className="luxe-search-item-info">
                        <span className="luxe-search-item-meta">
                          {product.brand} · {product.category}
                        </span>
                        <span className="luxe-search-item-title">{product.title}</span>
                      </div>

                      <div className="luxe-search-item-right">
                        <div className="luxe-search-item-pricing">
                          <span className="luxe-search-item-price">{product.formattedPrice}</span>
                          {product.formattedOriginalPrice && (
                            <span className="luxe-search-item-orig">
                              {product.formattedOriginalPrice}
                            </span>
                          )}
                        </div>

                        {isAvailable ? (
                          <button
                            type="button"
                            className={`luxe-search-add-btn ${isAdded ? 'is-added' : ''}`}
                            aria-label={`Add ${product.title} to bag`}
                            onClick={(e) => handleQuickAdd(e, product)}
                          >
                            {isAdded ? (
                              <Check size={15} strokeWidth={1.5} />
                            ) : (
                              <>
                                <Plus size={14} strokeWidth={1.5} />
                                {qtyInBag > 0 && (
                                  <span className="luxe-search-qty-pill">{qtyInBag}</span>
                                )}
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="luxe-search-soldout">Sold out</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <footer className="luxe-search-foot">
          <span className="luxe-search-hint">
            <kbd>↑</kbd> <kbd>↓</kbd> navigate · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close
          </span>
          <span className="luxe-search-total">
            <Layers size={12} strokeWidth={1.5} aria-hidden="true" />
            {products.length} curated {products.length === 1 ? 'item' : 'items'}
          </span>
        </footer>
      </div>
    </div>
  );
}
