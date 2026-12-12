import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Check,
  ShoppingBag,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Images,
} from 'lucide-react';
import { RUNWAY_LOOKS } from '../data/runwayLooks';
import { FALLBACK_WATCH_IMAGE, getProductById } from '../data/catalog';
import { trackProductEvent } from '../lib/analytics';
import { useCart, useCatalog, useRouter } from '../context/storeHooks';
import { CollectionSkeleton } from './PageSkeleton';
import './RunwayLookbook.css';

const MAX_LOOKS = 24;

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

export function RunwayLookbook({ looks: propLooks, initialIndex = 0 }) {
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
    if (propLooks) return propLooks.slice(0, MAX_LOOKS);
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
    return [...liveExtras, ...curatedRemaining].slice(0, MAX_LOOKS);
  }, [propLooks, catalogProducts, productLookup]);

  const totalLooks = looks.length;

  const [activeIndex, setActiveIndex] = useState(() =>
    totalLooks > 0 ? ((initialIndex % totalLooks) + totalLooks) % totalLooks : 0
  );
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [addedProductMap, setAddedProductMap] = useState({});
  const [stageAdded, setStageAdded] = useState(false);
  const [cartError, setCartError] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState('All');

  const railRef = useRef(null);
  const timersRef = useRef(new Map());

  const { addToCart, items } = useCart();
  const { navigate } = useRouter();

  const mobileCategories = useMemo(
    () => ['All', ...Array.from(new Set(catalogProducts.map((p) => p.category)))],
    [catalogProducts]
  );

  const mobileProducts = useMemo(
    () =>
      selectedCategory === 'All'
        ? catalogProducts
        : catalogProducts.filter((p) => p.category === selectedCategory),
    [catalogProducts, selectedCategory]
  );

  const railEntries = useMemo(
    () =>
      looks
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
    [looks, productLookup]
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

  const activeLook = looks[activeIndex] || looks[0];
  const featuredProduct = activeLook
    ? productLookup.get(activeLook.productIds[0]) || getProductById(activeLook.productIds[0])
    : null;

  const activeImages = useMemo(
    () => getProductImages(featuredProduct, activeLook?.modelImage),
    [featuredProduct, activeLook?.modelImage]
  );

  const safePhotoIndex =
    activeImages.length > 0 ? Math.min(activePhotoIndex, activeImages.length - 1) : 0;
  const activeImageSrc = activeImages[safePhotoIndex] || FALLBACK_WATCH_IMAGE;

  const handlePrevPhoto = useCallback(() => {
    if (activeImages.length <= 1) return;
    setActivePhotoIndex((prev) => (prev - 1 + activeImages.length) % activeImages.length);
  }, [activeImages.length]);

  const handleNextPhoto = useCallback(() => {
    if (activeImages.length <= 1) return;
    setActivePhotoIndex((prev) => (prev + 1) % activeImages.length);
  }, [activeImages.length]);

  // Scoped keyboard navigation: Up/Down switches watch, Left/Right switches photo
  const handleKeyDown = useCallback(
    (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectLook(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectLook(activeIndex - 1);
      } else if (e.key === 'ArrowRight' && activeImages.length > 1) {
        e.preventDefault();
        handleNextPhoto();
      } else if (e.key === 'ArrowLeft' && activeImages.length > 1) {
        e.preventDefault();
        handlePrevPhoto();
      }
    },
    [activeIndex, activeImages.length, selectLook, handleNextPhoto, handlePrevPhoto]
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

  const handleAddProduct = (e, product) => {
    e.stopPropagation();
    const res = addToCart(product.id);
    if (!res.ok) {
      setCartError(res.error || 'Could not add product.');
      const errTimer = window.setTimeout(() => setCartError(null), 2200);
      timersRef.current.set(`err-${product.id}`, errTimer);
      return;
    }

    setCartError(null);
    setAddedProductMap((prev) => ({ ...prev, [product.id]: true }));

    const prevTimer = timersRef.current.get(product.id);
    if (prevTimer) window.clearTimeout(prevTimer);

    const nextTimer = window.setTimeout(() => {
      setAddedProductMap((prev) => ({ ...prev, [product.id]: false }));
      timersRef.current.delete(product.id);
    }, 1500);
    timersRef.current.set(product.id, nextTimer);
  };

  const handleStageAddToCart = () => {
    if (!featuredProduct) return;
    const res = addToCart(featuredProduct.id);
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

  const handleBuyNow = () => {
    if (featuredProduct && !items.some((i) => i.productId === featuredProduct.id)) {
      addToCart(featuredProduct.id);
    }
    navigate('/checkout');
  };

  if (!activeLook) {
    return catalogLoading ? <CollectionSkeleton /> : null;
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
          <div className="rlb-mgrid-head-row">
            <span className="rlb-mgrid-eyebrow">Collection</span>
            <span className="rlb-mgrid-count">
              {mobileProducts.length} {mobileProducts.length === 1 ? 'timepiece' : 'timepieces'}
            </span>
          </div>
          <h1 className="rlb-mgrid-heading">Curated timepieces</h1>
          <div className="rlb-mgrid-rule" aria-hidden="true" />
        </header>

        <div className="rlb-mgrid-filters" role="tablist" aria-label="Filter collection">
          {mobileCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={selectedCategory === cat}
              className={`rlb-mgrid-pill ${selectedCategory === cat ? 'is-active' : ''}`}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="rlb-mgrid">
          {mobileProducts.map((product, index) => {
            const isAdded = Boolean(addedProductMap[product.id]);
            const photoCount = getProductImages(product, product.image).length;
            return (
              <article
                key={product.id}
                className="rlb-mgrid-card"
                style={{ '--stagger': Math.min(index, 5) }}
                onClick={() => navigate(`/product/${product.id}`)}
              >
                <div className="rlb-mgrid-square">
                  <span className="rlb-mgrid-index" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>

                  {photoCount > 1 && (
                    <span
                      className="rlb-mgrid-photos"
                      aria-label={`${photoCount} photos`}
                    >
                      <Images size={11} strokeWidth={1.6} />
                      <span>{photoCount}</span>
                    </span>
                  )}

                  <button
                    type="button"
                    className={`rlb-mgrid-add ${isAdded ? 'is-added' : ''}`}
                    aria-label={isAdded ? `${product.title} added to bag` : `Add ${product.title} to bag`}
                    onClick={(e) => handleAddProduct(e, product)}
                  >
                    {isAdded ? <Check size={16} strokeWidth={1.5} /> : <Plus size={16} strokeWidth={1.5} />}
                  </button>

                  <img
                    src={product.image || FALLBACK_WATCH_IMAGE}
                    alt={product.title}
                    className="rlb-mgrid-img"
                    loading={index < 6 ? 'eager' : 'lazy'}
                    onError={handleWatchImageError}
                  />
                  <div className="rlb-mgrid-shadow" aria-hidden="true" />
                </div>

                <div className="rlb-mgrid-info">
                  <span className="rlb-mgrid-cat">{product.category}</span>
                  <h2 className="rlb-mgrid-title">{product.title}</h2>
                  <div className="rlb-mgrid-foot">
                    <span className="rlb-mgrid-price">{product.formattedPrice}</span>
                    <span className="rlb-mgrid-view-cue" aria-hidden="true">
                      <ArrowUpRight size={16} strokeWidth={1.5} />
                    </span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {cartError && (
          <div className="rlb-mgrid-toast" role="alert">
            {cartError}
          </div>
        )}
      </div>

      {/* Clean Editorial Desktop Showcase (NO blurred watches behind) */}
      <div className="rlb-stage-shell">
        <div className="rlb-showcase" aria-live="polite">
          {/* Left: Crisp Single Watch Frame + Multi-Photo Gallery */}
          <div className="rlb-gallery-col">
            <div className="rlb-image-frame">
              {activeImages.length > 1 && (
                <>
                  <button
                    type="button"
                    className="rlb-nav-arrow is-prev"
                    aria-label="Previous photo"
                    onClick={handlePrevPhoto}
                  >
                    <ChevronLeft size={18} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="rlb-nav-arrow is-next"
                    aria-label="Next photo"
                    onClick={handleNextPhoto}
                  >
                    <ChevronRight size={18} strokeWidth={1.6} />
                  </button>
                  <span className="rlb-photo-counter" aria-live="polite">
                    {safePhotoIndex + 1} / {activeImages.length}
                  </span>
                </>
              )}

              <button
                type="button"
                className="rlb-image-trigger"
                aria-label={`Open ${featuredProduct?.title || activeLook.title} details`}
                onClick={() => featuredProduct && navigate(`/product/${featuredProduct.id}`)}
              >
                <img
                  key={`${featuredProduct?.id || activeLook.id}-${activeImageSrc}`}
                  src={activeImageSrc}
                  alt={`${featuredProduct?.title || activeLook.title} — photo ${safePhotoIndex + 1}`}
                  className="rlb-main-img"
                  draggable={false}
                  onError={handleWatchImageError}
                />
              </button>
              <div className="rlb-floor-shadow" aria-hidden="true" />
            </div>

            {activeImages.length > 1 && (
              <div className="rlb-thumb-strip" role="tablist" aria-label="Product photos">
                {activeImages.map((url, idx) => (
                  <button
                    key={`${url}-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={idx === safePhotoIndex}
                    aria-label={`View photo ${idx + 1}`}
                    className={`rlb-thumb-btn ${idx === safePhotoIndex ? 'is-active' : ''}`}
                    onClick={() => setActivePhotoIndex(idx)}
                  >
                    <img
                      src={url}
                      alt=""
                      loading="lazy"
                      onError={handleWatchImageError}
                    />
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
                  {String(activeIndex + 1).padStart(2, '0')} / {String(totalLooks).padStart(2, '0')}
                </span>
              </div>

              <h1 className="rlb-detail-title">{featuredProduct.title}</h1>
              <p className="rlb-detail-subtitle">{featuredProduct.subtitle}</p>
              <p className="rlb-detail-price">{featuredProduct.formattedPrice}</p>

              <div className="rlb-detail-divider" />

              <p className="rlb-detail-desc">{featuredProduct.description}</p>

              {featuredProduct.specs?.length > 0 && (
                <ul className="rlb-detail-specs" aria-label="Watch Specifications">
                  {featuredProduct.specs.slice(0, 4).map((spec) => (
                    <li key={spec}>{spec}</li>
                  ))}
                </ul>
              )}

              <div className="rlb-stage-actions">
                <button
                  type="button"
                  className="rlb-stage-buy-btn"
                  onClick={handleBuyNow}
                >
                  <ShoppingBag size={16} strokeWidth={1.5} />
                  <span>Buy now</span>
                </button>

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
            const isAdded = Boolean(addedProductMap[product.id]);
            const isSelected = lookIdx === activeIndex;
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
                    <p className="rlb-card-price">{product.formattedPrice}</p>
                  </div>

                  <button
                    type="button"
                    className={`rlb-add-btn ${isAdded ? 'is-added' : ''}`}
                    aria-label={isAdded ? `${product.title} added to bag` : `Add ${product.title} to bag`}
                    onClick={(e) => handleAddProduct(e, product)}
                  >
                    {isAdded ? <Check size={16} strokeWidth={1.5} /> : <Plus size={16} strokeWidth={1.5} />}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </aside>
    </section>
  );
}
