import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Minus,
  Trash2,
  Check,
  ShoppingBag,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Images,
  Play,
  Search,
  X,
} from 'lucide-react';
import { RUNWAY_LOOKS } from '../data/runwayLooks';
import {
  FALLBACK_WATCH_IMAGE,
  extractBrandOptions,
  extractCategoryOptions,
  filterCatalogProducts,
  findProductVariant,
  getDefaultVariant,
  getProductById,
  resolveCategoryNameBySlug,
  resolveColorGalleryImages,
  slugifyCategory,
} from '../data/catalog';
import { MAX_SEARCH_QUERY_LENGTH, sanitizeSearchQuery, searchCatalogProducts } from '../lib/search';
import { trackJourneyEvent, trackProductEvent } from '../lib/analytics';
import { getDiscountPercent } from '../lib/inventorySummary';
import { useCart, useCatalog, useRouter } from '../context/storeHooks';
import { useHorizontalSwipe } from '../hooks/useHorizontalSwipe';
import { ProductCardColorSwatches, ProductColorSelector } from './ColorSwatches';
import { ProductVideoPlayer } from './ProductVideoPlayer';
import { CollectionSkeleton } from './PageSkeleton';
import './RunwayLookbook.css';

const MOBILE_PAGE_SIZE = 24;

function handleWatchImageError(e) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_WATCH_IMAGE;
}

function getProductImages(product, fallbackImage) {
  const list = [];
  const seen = new Set();
  if (Array.isArray(product?.images)) {
    for (const url of product.images) {
      const clean = String(url || '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
  }
  const single = String(product?.image || fallbackImage || '').trim();
  if (single && !seen.has(single)) {
    list.unshift(single);
  }
  return list.length > 0 ? list : [FALLBACK_WATCH_IMAGE];
}

export function RunwayLookbook({
  looks: propLooks,
  initialIndex = 0,
  initialCategorySlug = null,
  initialSearchQuery = '',
}) {
  const { products: catalogProducts, loading: catalogLoading } = useCatalog();

  const productLookup = useMemo(() => {
    const map = new Map();
    for (const p of catalogProducts) {
      map.set(p.id, p);
      if (p.slug) map.set(p.slug, p);
    }
    return map;
  }, [catalogProducts]);

  const looks = useMemo(() => {
    if (propLooks) return propLooks;
    const liveExtras = catalogProducts
      .filter((p) => p.source === 'supabase')
      .map((p, idx) => ({
        id: `live-look-${p.id}`,
        lookNumber: String(idx + 1).padStart(2, '0'),
        title: p.title,
        modelImage: p.image || FALLBACK_WATCH_IMAGE,
        modelAlt: p.title,
        productIds: [p.id],
      }));
    const liveSlugs = new Set(
      catalogProducts.filter((p) => p.source === 'supabase').map((p) => p.slug)
    );
    const curatedRemaining = RUNWAY_LOOKS.filter((look) => {
      const prod = productLookup.get(look.productIds[0]) || getProductById(look.productIds[0]);
      return prod && !liveSlugs.has(prod.slug);
    });
    return [...liveExtras, ...curatedRemaining];
  }, [propLooks, catalogProducts, productLookup]);

  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [stageAdded, setStageAdded] = useState(false);
  const [cartError, setCartError] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(() =>
    resolveCategoryNameBySlug(catalogProducts, initialCategorySlug)
  );
  const [selectedBrand, setSelectedBrand] = useState('All');
  const [sortBy, setSortBy] = useState('featured');
  const [searchQuery, setSearchQuery] = useState(() => sanitizeSearchQuery(initialSearchQuery));
  const [mobileVisibleCount, setMobileVisibleCount] = useState(MOBILE_PAGE_SIZE);
  const [cardColorByProdId, setCardColorByProdId] = useState({});

  const resolvedInitialCategory = useMemo(
    () => resolveCategoryNameBySlug(catalogProducts, initialCategorySlug),
    [catalogProducts, initialCategorySlug]
  );

  useEffect(() => {
    setSelectedCategory(resolvedInitialCategory);
    setSelectedBrand('All');
    setSearchQuery(sanitizeSearchQuery(initialSearchQuery));
    setActiveIndex(0);
    setActivePhotoIndex(0);
    setMobileVisibleCount(MOBILE_PAGE_SIZE);
  }, [resolvedInitialCategory, initialSearchQuery]);

  const railRef = useRef(null);
  const timersRef = useRef(new Map());

  const { addToCart, updateQuantity, removeFromCart, items } = useCart();
  const { navigate } = useRouter();

  const cartEntryByProductId = useMemo(() => {
    const map = new Map();
    for (const entry of items) {
      if (!map.has(entry.productId)) {
        map.set(entry.productId, entry);
      }
    }
    return map;
  }, [items]);

  const filterCategories = useMemo(
    () => extractCategoryOptions(catalogProducts),
    [catalogProducts]
  );

  const filterBrands = useMemo(
    () => extractBrandOptions(catalogProducts, selectedCategory),
    [catalogProducts, selectedCategory]
  );

  const activeBrand = filterBrands.includes(selectedBrand) ? selectedBrand : 'All';

  const filteredProducts = useMemo(() => {
    const base = filterCatalogProducts(catalogProducts, {
      category: selectedCategory,
      brand: activeBrand,
    });
    const cleanQ = sanitizeSearchQuery(searchQuery);
    const searched = cleanQ ? searchCatalogProducts(base, cleanQ) : base;
    if (sortBy === 'price_asc') {
      return [...searched].sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    }
    if (sortBy === 'price_desc') {
      return [...searched].sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
    }
    return searched;
  }, [catalogProducts, selectedCategory, activeBrand, searchQuery, sortBy]);

  const filteredLooks = useMemo(() => {
    const orderById = new Map();
    filteredProducts.forEach((p, idx) => orderById.set(p.id, idx));
    const matched = looks.filter((look) => {
      const prod = productLookup.get(look.productIds[0]) || getProductById(look.productIds[0]);
      if (!prod) return false;
      if (catalogProducts.length === 0) return true;
      return orderById.has(prod.id);
    });
    if (sanitizeSearchQuery(searchQuery) || sortBy !== 'featured') {
      matched.sort((a, b) => {
        const ra = orderById.get(a.productIds[0]) ?? Number.MAX_SAFE_INTEGER;
        const rb = orderById.get(b.productIds[0]) ?? Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
    return matched;
  }, [looks, filteredProducts, productLookup, catalogProducts.length, searchQuery, sortBy]);

  const totalLooks = filteredLooks.length;
  const safeActiveIndex =
    totalLooks > 0 ? ((activeIndex % totalLooks) + totalLooks) % totalLooks : 0;

  const cleanSearchQuery = sanitizeSearchQuery(searchQuery);
  const hasActiveFilters =
    selectedCategory !== 'All' ||
    activeBrand !== 'All' ||
    sortBy !== 'featured' ||
    Boolean(cleanSearchQuery);

  const handleSortChange = useCallback((value) => {
    setSortBy(value);
    setActiveIndex(0);
    setActivePhotoIndex(0);
    setMobileVisibleCount(MOBILE_PAGE_SIZE);
    railRef.current?.scrollTo({ top: 0 });
  }, []);

  const handleSearchChange = useCallback((value) => {
    setSearchQuery(value);
    setActiveIndex(0);
    setActivePhotoIndex(0);
    setMobileVisibleCount(MOBILE_PAGE_SIZE);
    railRef.current?.scrollTo({ top: 0 });
  }, []);

  const handleSelectCategory = useCallback(
    (category) => {
      setSelectedCategory(category);
      const nextBrands = extractBrandOptions(catalogProducts, category);
      if (!nextBrands.includes(selectedBrand)) {
        setSelectedBrand('All');
      }
      setActiveIndex(0);
      setActivePhotoIndex(0);
      setMobileVisibleCount(MOBILE_PAGE_SIZE);
      railRef.current?.scrollTo({ top: 0 });
      navigate(
        category === 'All'
          ? '/collection/all'
          : `/collection/${encodeURIComponent(slugifyCategory(category))}`,
        { replace: true, preserveScroll: true }
      );
      if (category && category !== 'All') {
        trackJourneyEvent(
          'filter_change',
          `Category: ${category}`,
          `filter:cat:${category}`,
          { filter_type: 'category', value: category },
          2500
        );
      }
    },
    [catalogProducts, selectedBrand, navigate]
  );

  const handleSelectBrand = useCallback((brand) => {
    setSelectedBrand(brand);
    setActiveIndex(0);
    setActivePhotoIndex(0);
    setMobileVisibleCount(MOBILE_PAGE_SIZE);
    railRef.current?.scrollTo({ top: 0 });
    if (brand && brand !== 'All') {
      trackJourneyEvent(
        'filter_change',
        `Brand: ${brand}`,
        `filter:brand:${brand}`,
        { filter_type: 'brand', value: brand },
        2500
      );
    }
  }, []);

  const handleResetFilters = useCallback(() => {
    setSelectedCategory('All');
    setSelectedBrand('All');
    setSortBy('featured');
    setSearchQuery('');
    setActiveIndex(0);
    setActivePhotoIndex(0);
    setMobileVisibleCount(MOBILE_PAGE_SIZE);
    railRef.current?.scrollTo({ top: 0 });
    navigate('/collection/all', { replace: true, preserveScroll: true });
  }, [navigate]);

  const railEntries = useMemo(
    () =>
      filteredLooks
        .map((look, lookIdx) => {
          const product =
            productLookup.get(look.productIds[0]) || getProductById(look.productIds[0]);
          if (!product) return null;
          return {
            look,
            lookIdx,
            product,
            photoCount: getProductImages(product, look.modelImage).length,
          };
        })
        .filter(Boolean),
    [filteredLooks, productLookup]
  );

  // Sync active look from right-side scroll menu position
  const handleRailScroll = useCallback(() => {
    const el = railRef.current;
    if (!el || totalLooks <= 1) return;

    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;

    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    const nextIdx = Math.round(ratio * (totalLooks - 1));
    setActiveIndex((prev) => {
      if (prev !== nextIdx) {
        setActivePhotoIndex(0);
        return nextIdx;
      }
      return prev;
    });
  }, [totalLooks]);

  const selectLook = useCallback(
    (targetIdx) => {
      if (totalLooks <= 0) return;
      const wrapped = ((targetIdx % totalLooks) + totalLooks) % totalLooks;
      setActiveIndex(wrapped);
      setActivePhotoIndex(0);

      const el = railRef.current;
      if (!el || totalLooks <= 1) return;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll <= 0) return;

      const targetOffset = (wrapped / (totalLooks - 1)) * maxScroll;
      el.scrollTo({
        top: targetOffset,
        behavior: Math.abs(wrapped - activeIndex) > 1 ? 'auto' : 'smooth',
      });
    },
    [activeIndex, totalLooks]
  );

  // Cleanup active button timers on unmount
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  const activeLook = filteredLooks[safeActiveIndex] || filteredLooks[0] || null;
  const featuredProduct = activeLook
    ? productLookup.get(activeLook.productIds[0]) || getProductById(activeLook.productIds[0])
    : null;
  const [stageSelectedColorByProd, setStageSelectedColorByProd] = useState({});
  const [stageSelectedSizeByProd, setStageSelectedSizeByProd] = useState({});
  const [stageSelectedVariantId, setStageSelectedVariantId] = useState('');
  const defaultStageVariant = getDefaultVariant(featuredProduct);
  const stageColorOptions = featuredProduct?.colorOptions || [];
  const stageSizeOptions = featuredProduct?.sizeOptions || [];
  const activeStageColor = useMemo(() => {
    if (stageColorOptions.length === 0) return null;
    const saved = featuredProduct ? stageSelectedColorByProd[featuredProduct.id] : '';
    return (
      (saved && stageColorOptions.find((c) => c.slug === saved)) ||
      stageColorOptions[0]
    );
  }, [stageColorOptions, featuredProduct, stageSelectedColorByProd]);
  const activeStageSize = useMemo(() => {
    if (stageSizeOptions.length === 0) return '';
    const saved = featuredProduct ? stageSelectedSizeByProd[featuredProduct.id] : '';
    if (saved && stageSizeOptions.includes(saved)) return saved;
    return defaultStageVariant?.optionValue || defaultStageVariant?.size || stageSizeOptions[0] || '';
  }, [stageSizeOptions, featuredProduct, stageSelectedSizeByProd, defaultStageVariant?.optionValue, defaultStageVariant?.size]);
  const activeStageVariantId = useMemo(() => {
    if (!featuredProduct) return '';
    if (stageColorOptions.length > 0 || stageSizeOptions.length > 0) {
      const resolved = findProductVariant(featuredProduct, {
        colorSlugOrName: activeStageColor?.slug || '',
        sizeOrOptionValue: activeStageSize,
      });
      if (resolved?.id) return resolved.id;
    }
    return (
      (featuredProduct?.variants?.some((v) => v.id === stageSelectedVariantId)
        ? stageSelectedVariantId
        : '') ||
      defaultStageVariant?.id ||
      ''
    );
  }, [
    featuredProduct,
    stageColorOptions.length,
    stageSizeOptions.length,
    activeStageColor?.slug,
    activeStageSize,
    stageSelectedVariantId,
    defaultStageVariant?.id,
  ]);
  const stageCartEntry = useMemo(
    () =>
      featuredProduct
        ? items.find(
            (entry) =>
              entry.productId === featuredProduct.id &&
              (!activeStageVariantId || entry.variantId === activeStageVariantId)
          ) || null
        : null,
    [items, featuredProduct, activeStageVariantId]
  );

  const activeImages = useMemo(() => {
    if (featuredProduct && activeStageColor) {
      return resolveColorGalleryImages(featuredProduct, activeStageColor);
    }
    return getProductImages(featuredProduct, activeLook?.modelImage);
  }, [featuredProduct, activeStageColor, activeLook?.modelImage]);

  const activeMediaSlides = useMemo(() => {
    const slides = activeImages.map((url) => ({ type: 'image', url }));
    if (featuredProduct?.videoUrl) {
      slides.push({ type: 'video', url: featuredProduct.videoUrl });
    }
    return slides;
  }, [activeImages, featuredProduct?.videoUrl]);

  const safePhotoIndex =
    activeMediaSlides.length > 0 ? Math.min(activePhotoIndex, activeMediaSlides.length - 1) : 0;

  const handlePrevPhoto = useCallback(() => {
    if (activeMediaSlides.length <= 1) return;
    setActivePhotoIndex((prev) => (prev - 1 + activeMediaSlides.length) % activeMediaSlides.length);
  }, [activeMediaSlides.length]);

  const handleNextPhoto = useCallback(() => {
    if (activeMediaSlides.length <= 1) return;
    setActivePhotoIndex((prev) => (prev + 1) % activeMediaSlides.length);
  }, [activeMediaSlides.length]);

  const showcaseSwipe = useHorizontalSwipe({
    enabled: activeMediaSlides.length > 1,
    onNext: handleNextPhoto,
    onPrev: handlePrevPhoto,
  });

  // Scoped keyboard navigation: Up/Down switches watch, Left/Right switches media
  const handleKeyDown = useCallback(
    (e) => {
      const tag = e.target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        e.target?.isContentEditable ||
        e.target instanceof HTMLMediaElement ||
        e.target?.closest?.('video')
      ) {
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectLook(safeActiveIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectLook(safeActiveIndex - 1);
      } else if (e.key === 'ArrowRight' && activeMediaSlides.length > 1) {
        e.preventDefault();
        handleNextPhoto();
      } else if (e.key === 'ArrowLeft' && activeMediaSlides.length > 1) {
        e.preventDefault();
        handlePrevPhoto();
      }
    },
    [safeActiveIndex, activeMediaSlides.length, selectLook, handleNextPhoto, handlePrevPhoto]
  );

  // Record a Collection showcase focus view when shopper lingers >= 2.5s on a watch
  useEffect(() => {
    if (!featuredProduct) return undefined;
    const id = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        trackProductEvent(featuredProduct, 'lookbook_focus');
      }
    }, 2500);
    return () => window.clearTimeout(id);
  }, [featuredProduct]);

  const handleAddProduct = (e, product, activeColor = null) => {
    e.stopPropagation();
    const targetVariant = activeColor
      ? findProductVariant(product, { colorSlugOrName: activeColor.slug })
      : null;
    const res = addToCart(product.id, targetVariant?.id);
    if (!res.ok) {
      setCartError(res.error || 'Could not add product.');
      const errTimer = window.setTimeout(() => setCartError(null), 2200);
      timersRef.current.set(`err-${product.id}`, errTimer);
      return;
    }

    setCartError(null);

    const prevTimer = timersRef.current.get(product.id);
    if (prevTimer) window.clearTimeout(prevTimer);

    const nextTimer = window.setTimeout(() => {
      timersRef.current.delete(product.id);
    }, 1500);
    timersRef.current.set(product.id, nextTimer);
  };

  const handleStageAddToCart = () => {
    if (!featuredProduct) return;
    const res = addToCart(featuredProduct.id, activeStageVariantId);
    if (!res.ok) {
      setCartError(res.error || 'Could not add product.');
      const errTimer = window.setTimeout(() => setCartError(null), 2200);
      timersRef.current.set('stage-err', errTimer);
      return;
    }

    setCartError(null);
    setStageAdded(true);
    const prevTimer = timersRef.current.get('stage-add');
    if (prevTimer) window.clearTimeout(prevTimer);

    const nextTimer = window.setTimeout(() => {
      setStageAdded(false);
      timersRef.current.delete('stage-add');
    }, 1500);
    timersRef.current.set('stage-add', nextTimer);
  };

  const handleDecrementProduct = (e, product, existingEntry = null) => {
    e.stopPropagation();
    const entry = existingEntry || cartEntryByProductId.get(product.id);
    if (!entry) return;
    if (entry.quantity <= 1) {
      removeFromCart(entry.productId, entry.variantId);
    } else {
      updateQuantity(entry.productId, entry.variantId, -1);
    }
  };

  const handleStageDecrement = () => {
    if (!featuredProduct) return;
    const entry = stageCartEntry;
    if (!entry) return;
    if (entry.quantity <= 1) {
      removeFromCart(entry.productId, entry.variantId);
    } else {
      updateQuantity(entry.productId, entry.variantId, -1);
    }
  };

  const handleBuyNow = () => {
    if (featuredProduct && !stageCartEntry) {
      addToCart(featuredProduct.id, activeStageVariantId);
    }
    navigate('/checkout');
  };

  if (!looks.length) {
    if (catalogLoading) {
      return <CollectionSkeleton />;
    }
    return (
      <section className="rlb-root rlb-empty-shell" aria-label="Luxe Store Collection">
        <div className="rlb-empty-state">
          <span className="rlb-empty-eyebrow">Collection</span>
          <h1 className="rlb-empty-title">New collection coming soon</h1>
          <p className="rlb-empty-copy">
            Our curated collection is being refreshed with upcoming releases. Check back soon or
            reach out via Support if you are looking for a specific item.
          </p>
          <button
            type="button"
            className="rlb-empty-cta"
            onClick={() => navigate('/')}
          >
            Back to home
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      className="rlb-root"
      tabIndex={0}
      aria-label="Luxe Store Collection"
      onKeyDown={handleKeyDown}
    >
      {/* Phone-only Square Luxury Grid (hidden on PC & tablet) */}
      <div className="rlb-mobile-grid-view">
        <header className="rlb-mgrid-header">
          <button
            type="button"
            className="rlb-cat-back-btn"
            onClick={() => navigate('/categories')}
          >
            <ArrowLeft size={14} strokeWidth={1.6} />
            <span>Categories</span>
          </button>
          <div className="rlb-mgrid-head-row">
            <h1 className="rlb-mgrid-heading">
              {selectedCategory === 'All' ? 'Curated collection' : selectedCategory}
            </h1>
            <span className="rlb-mgrid-count">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
            </span>
          </div>
        </header>

        <div className="rlb-mgrid-filters" role="tablist" aria-label="Filter collection by category">
          {filterCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={selectedCategory === cat}
              className={`rlb-mgrid-pill ${selectedCategory === cat ? 'is-active' : ''}`}
              onClick={() => handleSelectCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="rlb-mgrid-brand-row">
          <label className="rlb-mgrid-search-wrap">
            <Search size={15} strokeWidth={1.5} className="rlb-search-inline-icon" aria-hidden="true" />
            <input
              type="search"
              className="rlb-mgrid-search-input"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Filter by name, brand, SKU..."
              aria-label="Filter collection by search query"
              maxLength={MAX_SEARCH_QUERY_LENGTH}
            />
            {searchQuery && (
              <button
                type="button"
                className="rlb-search-inline-clear"
                aria-label="Clear filter search"
                onClick={() => handleSearchChange('')}
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            )}
          </label>
          {filterBrands.length > 1 && (
            <label className="rlb-mgrid-brand-wrap">
              <span className="rlb-mgrid-brand-label">Brand</span>
              <select
                aria-label="Filter collection by brand"
                className="rlb-mgrid-brand-select"
                value={activeBrand}
                onChange={(e) => handleSelectBrand(e.target.value)}
              >
                {filterBrands.map((brand) => (
                  <option key={brand} value={brand}>
                    {brand === 'All' ? 'All brands' : brand}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="rlb-mgrid-brand-wrap">
            <span className="rlb-mgrid-brand-label">Sort</span>
            <select
              aria-label="Sort collection"
              className="rlb-mgrid-brand-select"
              value={sortBy}
              onChange={(e) => handleSortChange(e.target.value)}
            >
              <option value="featured">Newest</option>
              <option value="price_asc">Price: Low to high</option>
              <option value="price_desc">Price: High to low</option>
            </select>
          </label>
          {hasActiveFilters && (
            <button
              type="button"
              className="rlb-pc-reset-btn"
              onClick={handleResetFilters}
            >
              Reset
            </button>
          )}
        </div>

        {filteredProducts.length === 0 ? (
          <div className="rlb-filter-empty is-mobile">
            <p>
              {cleanSearchQuery
                ? `No items match "${cleanSearchQuery}".`
                : 'No items match the selected category and brand filters.'}
            </p>
            <button type="button" className="rlb-pc-reset-btn" onClick={handleResetFilters}>
              Show all items
            </button>
          </div>
        ) : (
        <div className="rlb-mgrid">
          {filteredProducts.slice(0, mobileVisibleCount).map((product, index) => {
            const colorOpts = product.colorOptions || [];
            const activeColor =
              (cardColorByProdId[product.id] &&
                colorOpts.find((c) => c.slug === cardColorByProdId[product.id])) ||
              colorOpts[0] ||
              null;
            const targetVariant = activeColor
              ? findProductVariant(product, { colorSlugOrName: activeColor.slug })
              : null;
            const cartEntry =
              (targetVariant &&
                items.find(
                  (entry) => entry.productId === product.id && entry.variantId === targetVariant.id
                )) ||
              cartEntryByProductId.get(product.id);
            const qtyInCart = cartEntry?.quantity || 0;
            const photoCount = getProductImages(product, product.image).length;
            const cardImage = activeColor?.image || product.image || FALLBACK_WATCH_IMAGE;
            const cardFormattedPrice = activeColor?.formattedPrice || product.formattedPrice;
            const cardFormattedOrig = activeColor
              ? activeColor.formattedOriginalPrice
              : product.formattedOriginalPrice;
            return (
              <article
                key={product.id}
                className="rlb-mgrid-card"
                style={{ '--stagger': Math.min(index, 5) }}
                onClick={() =>
                  navigate(
                    `/product/${product.id}${
                      activeColor ? `?color=${encodeURIComponent(activeColor.slug)}` : ''
                    }`
                  )
                }
              >
                <div className="rlb-mgrid-square">
                  {qtyInCart > 0 ? (
                    <div
                      className="rlb-mgrid-qty"
                      role="group"
                      aria-label={`${product.title} quantity in bag`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="rlb-qty-btn"
                        aria-label={qtyInCart <= 1 ? `Remove ${product.title} from bag` : `Decrease ${product.title} quantity`}
                        onClick={(e) => handleDecrementProduct(e, product, cartEntry)}
                      >
                        {qtyInCart <= 1 ? (
                          <Trash2 size={13} strokeWidth={1.6} />
                        ) : (
                          <Minus size={13} strokeWidth={1.8} />
                        )}
                      </button>
                      <span className="rlb-qty-value" aria-live="polite">
                        {qtyInCart}
                      </span>
                      <button
                        type="button"
                        className="rlb-qty-btn"
                        aria-label={`Increase ${product.title} quantity`}
                        onClick={(e) => handleAddProduct(e, product, activeColor)}
                      >
                        <Plus size={13} strokeWidth={1.8} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="rlb-mgrid-add"
                      aria-label={`Add ${product.title} to bag`}
                      onClick={(e) => handleAddProduct(e, product, activeColor)}
                    >
                      <Plus size={16} strokeWidth={1.5} />
                    </button>
                  )}

                  <img
                    src={cardImage}
                    alt={product.title}
                    className="rlb-mgrid-img"
                    loading={index < 6 ? 'eager' : 'lazy'}
                    onError={handleWatchImageError}
                  />
                </div>

                <div className="rlb-mgrid-info">
                  <ProductCardColorSwatches
                    colors={colorOpts}
                    activeColor={activeColor}
                    productTitle={product.title}
                    onSelectColor={(slug) =>
                      setCardColorByProdId((prev) => ({ ...prev, [product.id]: slug }))
                    }
                  />
                  <span className="rlb-mgrid-cat">
                    {String(index + 1).padStart(2, '0')} · {product.category}
                    {photoCount > 1 ? ` · ${photoCount} photos` : ''}
                    {product.videoUrl ? ' · Video' : ''}
                  </span>
                  <h2 className="rlb-mgrid-title">{product.title}</h2>
                  <div className="rlb-mgrid-foot">
                    <div className="rlb-price-pair">
                      <span className="rlb-mgrid-price">{cardFormattedPrice}</span>
                      {cardFormattedOrig && (
                        <span className="rlb-mgrid-orig">{cardFormattedOrig}</span>
                      )}
                    </div>
                    <span className="rlb-mgrid-view-cue" aria-hidden="true">
                      <ArrowUpRight size={16} strokeWidth={1.5} />
                    </span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        )}

        {filteredProducts.length > mobileVisibleCount && (
          <div className="rlb-mgrid-more-wrap">
            <button
              type="button"
              className="rlb-mgrid-more-btn"
              onClick={() => setMobileVisibleCount((c) => c + MOBILE_PAGE_SIZE)}
            >
              Show more ({filteredProducts.length - mobileVisibleCount} left)
            </button>
            <button
              type="button"
              className="rlb-mgrid-more-btn rlb-mgrid-all-btn"
              onClick={() => setMobileVisibleCount(filteredProducts.length)}
            >
              Show all ({filteredProducts.length})
            </button>
          </div>
        )}

        {cartError && (
          <div className="rlb-mgrid-toast" role="alert">
            {cartError}
          </div>
        )}
      </div>

      {/* Clean Editorial Desktop Showcase (NO blurred watches behind) */}
      <div className="rlb-stage-shell">
        <div className="rlb-pc-filters" role="region" aria-label="Filter collection">
          <div className="rlb-pc-cat-row" role="tablist" aria-label="Filter by category">
            <button
              type="button"
              className="rlb-cat-back-btn is-desktop"
              onClick={() => navigate('/categories')}
            >
              <ArrowLeft size={13} strokeWidth={1.6} />
              <span>Categories</span>
            </button>
            {filterCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={selectedCategory === cat}
                className={`rlb-pc-pill ${selectedCategory === cat ? 'is-active' : ''}`}
                onClick={() => handleSelectCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="rlb-pc-filter-controls">
            <label className="rlb-pc-search-wrap">
              <Search size={14} strokeWidth={1.5} className="rlb-search-inline-icon" aria-hidden="true" />
              <input
                type="search"
                className="rlb-pc-search-input"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search collection..."
                aria-label="Search within collection"
                maxLength={MAX_SEARCH_QUERY_LENGTH}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="rlb-search-inline-clear"
                  aria-label="Clear collection search"
                  onClick={() => handleSearchChange('')}
                >
                  <X size={13} strokeWidth={1.5} />
                </button>
              )}
            </label>
            {filterBrands.length > 1 && (
              <label className="rlb-pc-brand-wrap">
                <span className="rlb-pc-brand-label">Brand</span>
                <select
                  aria-label="Filter by brand"
                  className="rlb-pc-brand-select"
                  value={activeBrand}
                  onChange={(e) => handleSelectBrand(e.target.value)}
                >
                  {filterBrands.map((brand) => (
                    <option key={brand} value={brand}>
                      {brand === 'All' ? 'All brands' : brand}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="rlb-pc-brand-wrap">
              <span className="rlb-pc-brand-label">Sort</span>
              <select
                aria-label="Sort collection"
                className="rlb-pc-brand-select"
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value)}
              >
                <option value="featured">Newest</option>
                <option value="price_asc">Price: Low to high</option>
                <option value="price_desc">Price: High to low</option>
              </select>
            </label>

            <span className="rlb-pc-count">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                className="rlb-pc-reset-btn"
                onClick={handleResetFilters}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {!activeLook ? (
          <div className="rlb-filter-empty">
            <p>
              {cleanSearchQuery
                ? `No items match "${cleanSearchQuery}".`
                : 'No items match the selected category and brand filters.'}
            </p>
            <button type="button" className="rlb-pc-reset-btn" onClick={handleResetFilters}>
              Show all items
            </button>
          </div>
        ) : (
        <div className="rlb-showcase" aria-live="polite">
          {/* Left: Crisp Single Watch Frame + Multi-Photo Gallery */}
          <div className="rlb-gallery-col">
            <div className="rlb-image-frame" {...showcaseSwipe.handlers}>
              {activeMediaSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    className="rlb-nav-arrow is-prev"
                    aria-label="Previous media"
                    onClick={handlePrevPhoto}
                  >
                    <ChevronLeft size={18} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="rlb-nav-arrow is-next"
                    aria-label="Next media"
                    onClick={handleNextPhoto}
                  >
                    <ChevronRight size={18} strokeWidth={1.6} />
                  </button>
                  <span className="rlb-photo-counter" aria-live="polite">
                    {safePhotoIndex + 1} / {activeMediaSlides.length}
                  </span>
                </>
              )}

              <div className="rlb-carousel-viewport">
                <div
                  className={`rlb-carousel-track ${showcaseSwipe.isDragging ? 'is-dragging' : ''}`}
                  style={{
                    transform: `translate3d(calc(-${safePhotoIndex * 100}% + ${showcaseSwipe.dragOffsetX}px), 0, 0)`,
                  }}
                >
                  {(activeMediaSlides.length > 0
                    ? activeMediaSlides
                    : [{ type: 'image', url: FALLBACK_WATCH_IMAGE }]
                  ).map((slide, idx) => (
                    <div
                      key={`${featuredProduct?.id || activeLook.id}-${slide.type}-${slide.url}-${idx}`}
                      className="rlb-carousel-slide"
                    >
                      {slide.type === 'video' ? (
                        <ProductVideoPlayer
                          src={slide.url}
                          poster={featuredProduct?.image || undefined}
                          active={idx === safePhotoIndex}
                          className="rlb-main-video"
                          title={`${featuredProduct?.title || activeLook.title} product video`}
                        />
                      ) : (
                        <button
                          type="button"
                          className="rlb-image-trigger"
                          aria-label={`Open ${featuredProduct?.title || activeLook.title} details`}
                          onClick={() => {
                            if (showcaseSwipe.wasSwipedRef.current) return;
                            if (featuredProduct) {
                              navigate(
                                `/product/${featuredProduct.id}${
                                  activeStageColor ? `?color=${encodeURIComponent(activeStageColor.slug)}` : ''
                                }`
                              );
                            }
                          }}
                        >
                          <img
                            src={slide.url}
                            alt={`${featuredProduct?.title || activeLook.title} — photo ${idx + 1}`}
                            className="rlb-main-img"
                            draggable={false}
                            onError={handleWatchImageError}
                          />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="rlb-floor-shadow" aria-hidden="true" />
            </div>

            {activeMediaSlides.length > 1 && (
              <div className="rlb-thumb-strip" role="tablist" aria-label="Product media">
                {activeMediaSlides.map((slide, idx) => (
                  <button
                    key={`${slide.type}-${slide.url}-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={idx === safePhotoIndex}
                    aria-label={slide.type === 'video' ? 'Play product video' : `View photo ${idx + 1}`}
                    className={`rlb-thumb-btn ${slide.type === 'video' ? 'rlb-thumb-video' : ''} ${idx === safePhotoIndex ? 'is-active' : ''}`}
                    onClick={() => setActivePhotoIndex(idx)}
                  >
                    {slide.type === 'video' ? (
                      <>
                        <Play size={15} strokeWidth={1.7} />
                        <span>Video</span>
                      </>
                    ) : (
                      <img
                        src={slide.url}
                        alt=""
                        loading="lazy"
                        onError={handleWatchImageError}
                      />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Always-visible Product Details & Actions */}
          {featuredProduct && (
            <div className="rlb-detail-panel" key={featuredProduct.id}>
              <div className="rlb-detail-eyebrow-row">
                <span className="rlb-detail-category">{featuredProduct.category}</span>
                <span className="rlb-detail-index">
                  {String(safeActiveIndex + 1).padStart(2, '0')} / {String(totalLooks).padStart(2, '0')}
                </span>
              </div>

              <h1 className="rlb-detail-title">{featuredProduct.title}</h1>
              <p className="rlb-detail-subtitle">{featuredProduct.subtitle}</p>
              <div className="rlb-detail-price-row">
                <p className="rlb-detail-price">
                  {activeStageColor?.formattedPrice || featuredProduct.formattedPrice}
                </p>
                {(activeStageColor
                  ? activeStageColor.formattedOriginalPrice
                  : featuredProduct.formattedOriginalPrice) && (
                  <>
                    <span className="rlb-detail-orig">
                      {activeStageColor
                        ? activeStageColor.formattedOriginalPrice
                        : featuredProduct.formattedOriginalPrice}
                    </span>
                    {getDiscountPercent(
                      activeStageColor?.price ?? featuredProduct.price,
                      activeStageColor
                        ? activeStageColor.originalPrice
                        : featuredProduct.originalPrice
                    ) > 0 && (
                      <span className="rlb-discount-pill">
                        {getDiscountPercent(
                          activeStageColor?.price ?? featuredProduct.price,
                          activeStageColor
                            ? activeStageColor.originalPrice
                            : featuredProduct.originalPrice
                        )}
                        % off
                      </span>
                    )}
                  </>
                )}
              </div>

              <div className="rlb-detail-divider" />

              <p className="rlb-detail-desc">{featuredProduct.description}</p>

              {featuredProduct.specs?.length > 0 && (
                <ul className="rlb-detail-specs" aria-label="Product Specifications">
                  {featuredProduct.specs.slice(0, 4).map((spec) => (
                    <li key={spec}>{spec}</li>
                  ))}
                </ul>
              )}

              <ProductColorSelector
                colors={stageColorOptions}
                activeColor={activeStageColor}
                onSelectColor={(slug) => {
                  setStageSelectedColorByProd((prev) => ({
                    ...prev,
                    [featuredProduct.id]: slug,
                  }));
                  setActivePhotoIndex(0);
                }}
                onImageError={handleWatchImageError}
              />

              {stageSizeOptions.length > 1 ? (
                <div className="rlb-detail-sizes">
                  <span className="rlb-detail-size-label">
                    {featuredProduct.variantLabel ||
                      (featuredProduct.isShoe ? 'Select Size (EU / UK)' : 'Select Size')}
                    {activeStageSize ? `: ${activeStageSize}` : ''}
                  </span>
                  <div
                    className="rlb-detail-size-list"
                    role="radiogroup"
                    aria-label={featuredProduct.variantLabel || 'Product options'}
                  >
                    {stageSizeOptions.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        role="radio"
                        aria-checked={activeStageSize === opt}
                        className={`rlb-size-btn ${
                          activeStageSize === opt ? 'is-selected' : ''
                        }`}
                        onClick={() =>
                          setStageSelectedSizeByProd((prev) => ({
                            ...prev,
                            [featuredProduct.id]: opt,
                          }))
                        }
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : stageColorOptions.length === 0 && featuredProduct.variants?.length > 1 ? (
                <div className="rlb-detail-sizes">
                  <span className="rlb-detail-size-label">
                    {featuredProduct.variantLabel ||
                      (featuredProduct.isShoe ? 'Select Size (EU / UK)' : 'Select Option')}
                  </span>
                  <div
                    className="rlb-detail-size-list"
                    role="radiogroup"
                    aria-label={featuredProduct.variantLabel || 'Product options'}
                  >
                    {featuredProduct.variants.map((variant) => (
                      <button
                        key={variant.id}
                        type="button"
                        role="radio"
                        aria-checked={activeStageVariantId === variant.id}
                        className={`rlb-size-btn ${
                          activeStageVariantId === variant.id ? 'is-selected' : ''
                        }`}
                        onClick={() => setStageSelectedVariantId(variant.id)}
                      >
                        {variant.optionValue || variant.size || variant.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="rlb-stage-actions">
                <button
                  type="button"
                  className="rlb-stage-buy-btn"
                  onClick={handleBuyNow}
                >
                  <ShoppingBag size={16} strokeWidth={1.5} />
                  <span>Buy now</span>
                </button>

                {stageCartEntry?.quantity > 0 ? (
                  <div
                    className="rlb-stage-qty"
                    role="group"
                    aria-label={`${featuredProduct.title} quantity in bag`}
                  >
                    <button
                      type="button"
                      className="rlb-stage-qty-btn"
                      aria-label={
                        stageCartEntry.quantity <= 1
                          ? `Remove ${featuredProduct.title} from bag`
                          : `Decrease ${featuredProduct.title} quantity`
                      }
                      onClick={handleStageDecrement}
                    >
                      {stageCartEntry.quantity <= 1 ? (
                        <Trash2 size={15} strokeWidth={1.6} />
                      ) : (
                        <Minus size={15} strokeWidth={1.8} />
                      )}
                    </button>
                    <span className="rlb-stage-qty-value" aria-live="polite">
                      {stageCartEntry.quantity}
                    </span>
                    <button
                      type="button"
                      className="rlb-stage-qty-btn"
                      aria-label={`Increase ${featuredProduct.title} quantity`}
                      onClick={handleStageAddToCart}
                    >
                      <Plus size={15} strokeWidth={1.8} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`rlb-stage-cart-btn ${stageAdded ? 'is-added' : ''}`}
                    onClick={handleStageAddToCart}
                  >
                    {stageAdded ? (
                      <>
                        <Check size={16} strokeWidth={1.5} />
                        <span>Added to bag</span>
                      </>
                    ) : (
                      <>
                        <Plus size={16} strokeWidth={1.5} />
                        <span>Add to bag</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  className="rlb-stage-view-btn"
                  onClick={() => navigate(`/product/${featuredProduct.id}`)}
                >
                  <span>Details</span>
                  <ArrowUpRight size={15} strokeWidth={1.5} />
                </button>
              </div>
            </div>
          )}
        </div>
        )}

        {cartError && (
          <div className="rlb-error-toast" role="alert">
            {cartError}
          </div>
        )}
      </div>

      {/* Right-Side Scroll Menu (PC & Tablet) */}
      <aside
        className="rlb-rail"
        ref={railRef}
        onScroll={handleRailScroll}
        aria-label="Collection Scroll Menu"
      >
        <div className="rlb-rail-list">
          {railEntries.map(({ look, lookIdx, product, photoCount }, idx) => {
            const cartEntry = cartEntryByProductId.get(product.id);
            const qtyInCart = cartEntry?.quantity || 0;
            const isSelected = lookIdx === safeActiveIndex;
            return (
              <article
                key={`${look.id}-${product.id}`}
                className={`rlb-card ${idx % 2 === 0 ? 'is-even' : 'is-odd'} ${
                  isSelected ? 'is-selected' : ''
                }`}
                onClick={() => selectLook(lookIdx)}
              >
                <div className="rlb-card-media">
                  {photoCount > 1 && (
                    <span className="rlb-card-photo-badge" aria-label={`${photoCount} photos`}>
                      <Images size={11} strokeWidth={1.6} />
                      <span>{photoCount}</span>
                    </span>
                  )}
                  <img
                    src={product.image || FALLBACK_WATCH_IMAGE}
                    alt={product.title}
                    className="rlb-card-img"
                    loading={idx < 6 ? 'eager' : 'lazy'}
                    onError={handleWatchImageError}
                  />
                </div>

                <div className="rlb-card-bottom">
                  <div className="rlb-card-meta">
                    <h2 className="rlb-card-title">{product.title}</h2>
                    <div className="rlb-price-pair">
                      <p className="rlb-card-price">{product.formattedPrice}</p>
                      {product.formattedOriginalPrice && (
                        <span className="rlb-card-orig">{product.formattedOriginalPrice}</span>
                      )}
                    </div>
                  </div>

                  {qtyInCart > 0 ? (
                    <div
                      className="rlb-rail-qty"
                      role="group"
                      aria-label={`${product.title} quantity in bag`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="rlb-qty-btn"
                        aria-label={qtyInCart <= 1 ? `Remove ${product.title} from bag` : `Decrease ${product.title} quantity`}
                        onClick={(e) => handleDecrementProduct(e, product)}
                      >
                        {qtyInCart <= 1 ? (
                          <Trash2 size={13} strokeWidth={1.6} />
                        ) : (
                          <Minus size={13} strokeWidth={1.8} />
                        )}
                      </button>
                      <span className="rlb-qty-value" aria-live="polite">
                        {qtyInCart}
                      </span>
                      <button
                        type="button"
                        className="rlb-qty-btn"
                        aria-label={`Increase ${product.title} quantity`}
                        onClick={(e) => handleAddProduct(e, product)}
                      >
                        <Plus size={13} strokeWidth={1.8} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="rlb-add-btn"
                      aria-label={`Add ${product.title} to bag`}
                      onClick={(e) => handleAddProduct(e, product)}
                    >
                      <Plus size={16} strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </aside>
    </section>
  );
}
