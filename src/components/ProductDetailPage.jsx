import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Minus, Play, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { FALLBACK_WATCH_IMAGE, getDefaultVariant, getProductById } from '../data/catalog';
import { useCart, useCatalog, useRouter } from '../context/storeHooks';
import { flushProductViewDuration, trackProductEvent } from '../lib/analytics';
import { ProductDetailSkeleton } from './PageSkeleton';
import './ProductDetailPage.css';

function handleWatchImgError(e) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_WATCH_IMAGE;
}

export function ProductDetailPage({ productId }) {
  const { products, loading: catalogLoading } = useCatalog();
  const product = useMemo(
    () =>
      products.find((p) => p.id === productId || p.slug === productId || p.sku === productId) ||
      getProductById(productId),
    [products, productId]
  );
  const { navigate } = useRouter();
  const { items, addToCart, updateQuantity, removeFromCart } = useCart();

  const defaultVariant = getDefaultVariant(product);
  const [selectedVariantId, setSelectedVariantId] = useState(defaultVariant?.id || '');
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [added, setAdded] = useState(false);

  const activeVariantId = selectedVariantId || defaultVariant?.id || '';
  const cartEntry = useMemo(
    () =>
      product
        ? items.find(
            (entry) =>
              entry.productId === product.id &&
              (!activeVariantId || entry.variantId === activeVariantId)
          ) || null
        : null,
    [items, product, activeVariantId]
  );
  const qtyInCart = cartEntry?.quantity || 0;

  const handleDecrement = () => {
    if (!cartEntry) return;
    if (cartEntry.quantity <= 1) {
      removeFromCart(cartEntry.productId, cartEntry.variantId);
    } else {
      updateQuantity(cartEntry.productId, cartEntry.variantId, -1);
    }
  };

  // Track product view + real visible dwell time (pauses when tab is hidden)
  useEffect(() => {
    if (!product) return undefined;

    let cancelled = false;
    let viewId = null;
    let accumulatedMs = 0;
    let visibleSince = document.visibilityState === 'visible' ? Date.now() : null;

    const getElapsedSeconds = () => {
      const liveMs = visibleSince !== null ? Date.now() - visibleSince : 0;
      return Math.round((accumulatedMs + liveMs) / 1000);
    };

    const flush = () => {
      if (!viewId) return;
      const secs = getElapsedSeconds();
      if (secs >= 1) {
        flushProductViewDuration(viewId, secs);
      }
    };

    trackProductEvent(product, 'product_view').then((id) => {
      if (!cancelled) {
        viewId = id;
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (visibleSince !== null) {
          accumulatedMs += Date.now() - visibleSince;
          visibleSince = null;
        }
        flush();
      } else {
        visibleSince = Date.now();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flush);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [product]);

  const galleryImages = useMemo(() => {
    if (!product) return [];
    if (Array.isArray(product.images) && product.images.length > 0) {
      return product.images;
    }
    return product.image ? [product.image] : [];
  }, [product]);

  const mediaSlides = useMemo(() => {
    const slides = galleryImages.map((url) => ({ type: 'image', url }));
    if (product?.videoUrl) {
      slides.push({ type: 'video', url: product.videoUrl });
    }
    return slides;
  }, [galleryImages, product?.videoUrl]);

  if (!product && catalogLoading) {
    return <ProductDetailSkeleton />;
  }

  if (!product) {
    return (
      <main className="pdp-page">
        <div className="pdp-not-found">
          <h1>Timepiece not found</h1>
          <button type="button" className="pdp-back-btn" onClick={() => navigate('/collection')}>
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Back to collection</span>
          </button>
        </div>
      </main>
    );
  }

  const safeImageIndex =
    mediaSlides.length > 0 ? Math.min(activeImageIndex, mediaSlides.length - 1) : 0;
  const currentSlide = mediaSlides[safeImageIndex] || {
    type: 'image',
    url: product.image || FALLBACK_WATCH_IMAGE,
  };
  const hasMultipleSlides = mediaSlides.length > 1;

  const stepImage = (delta) => {
    if (mediaSlides.length <= 1) return;
    setActiveImageIndex(
      (prev) => (prev + delta + mediaSlides.length) % mediaSlides.length
    );
  };

  const handleAdd = () => {
    const res = addToCart(product.id, selectedVariantId);
    if (res.ok) {
      setAdded(true);
      window.setTimeout(() => setAdded(false), 1500);
    }
  };

  const handleBuyNow = () => {
    if (!cartEntry) {
      const res = addToCart(product.id, selectedVariantId);
      if (!res.ok) return;
    }
    navigate('/checkout');
  };

  return (
    <main className="pdp-page">
      <div className="pdp-container">
        <button type="button" className="pdp-back-btn" onClick={() => navigate('/collection')}>
          <ArrowLeft size={16} strokeWidth={1.5} />
          <span>Back to collection</span>
        </button>

        <div className="pdp-grid">
          <div className="pdp-gallery">
            <div
              className="pdp-media"
              tabIndex={hasMultipleSlides ? 0 : undefined}
              onKeyDown={(e) => {
                if (!hasMultipleSlides) return;
                if (e.target instanceof HTMLMediaElement || e.target?.closest?.('video')) {
                  return;
                }
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  stepImage(1);
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  stepImage(-1);
                }
              }}
            >
              {currentSlide.type === 'video' ? (
                <video
                  key={currentSlide.url}
                  src={currentSlide.url}
                  poster={product.image || undefined}
                  controls
                  autoPlay
                  muted
                  loop
                  playsInline
                  className="pdp-video"
                />
              ) : (
                <img
                  src={currentSlide.url}
                  alt={`${product.title}${hasMultipleSlides ? ` — media ${safeImageIndex + 1} of ${mediaSlides.length}` : ''}`}
                  className="pdp-img"
                  onError={handleWatchImgError}
                />
              )}

              {hasMultipleSlides && (
                <>
                  <button
                    type="button"
                    className="pdp-nav-btn pdp-nav-prev"
                    aria-label="Previous media"
                    onClick={() => stepImage(-1)}
                  >
                    <ChevronLeft size={18} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    className="pdp-nav-btn pdp-nav-next"
                    aria-label="Next media"
                    onClick={() => stepImage(1)}
                  >
                    <ChevronRight size={18} strokeWidth={1.5} />
                  </button>
                  <span className="pdp-photo-count" aria-live="polite">
                    {safeImageIndex + 1} / {mediaSlides.length}
                  </span>
                </>
              )}
            </div>

            {hasMultipleSlides && (
              <div className="pdp-thumbs" role="tablist" aria-label="Product media">
                {mediaSlides.map((slide, idx) => (
                  <button
                    key={`${slide.type}-${slide.url}-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={idx === safeImageIndex}
                    aria-label={slide.type === 'video' ? 'Watch timepiece video' : `View photo ${idx + 1}`}
                    className={`pdp-thumb-btn ${slide.type === 'video' ? 'pdp-thumb-video' : ''} ${idx === safeImageIndex ? 'is-active' : ''}`}
                    onClick={() => setActiveImageIndex(idx)}
                  >
                    {slide.type === 'video' ? (
                      <>
                        <Play size={16} strokeWidth={1.7} />
                        <span>Video</span>
                      </>
                    ) : (
                      <img
                        src={slide.url}
                        alt={`${product.title} thumbnail ${idx + 1}`}
                        onError={handleWatchImgError}
                      />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pdp-info">
            <span className="pdp-category">{product.category}</span>
            <h1 className="pdp-title">{product.title}</h1>
            <p className="pdp-subtitle">{product.subtitle}</p>
            <p className="pdp-price">{product.formattedPrice}</p>

            <p className="pdp-description">{product.description}</p>

            {product.variants?.length > 0 && (
              <div className="pdp-variants">
                <span className="pdp-label">Edition and case size</span>
                <div className="pdp-variant-list">
                  {product.variants.map((variant) => (
                    <button
                      key={variant.id}
                      type="button"
                      className={`pdp-variant-btn ${selectedVariantId === variant.id ? 'is-selected' : ''}`}
                      onClick={() => setSelectedVariantId(variant.id)}
                    >
                      {variant.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pdp-actions">
              <button type="button" className="pdp-buy-btn" onClick={handleBuyNow}>
                <ShoppingBag size={16} strokeWidth={1.6} />
                <span>Buy now</span>
              </button>

              {qtyInCart > 0 ? (
                <div
                  className="pdp-qty-stepper"
                  role="group"
                  aria-label={`${product.title} quantity in bag`}
                >
                  <button
                    type="button"
                    className="pdp-qty-btn"
                    aria-label={qtyInCart <= 1 ? `Remove ${product.title} from bag` : `Decrease ${product.title} quantity`}
                    onClick={handleDecrement}
                  >
                    {qtyInCart <= 1 ? (
                      <Trash2 size={16} strokeWidth={1.6} />
                    ) : (
                      <Minus size={16} strokeWidth={1.8} />
                    )}
                  </button>
                  <span className="pdp-qty-value" aria-live="polite">
                    {qtyInCart}
                  </span>
                  <button
                    type="button"
                    className="pdp-qty-btn"
                    aria-label={`Increase ${product.title} quantity`}
                    onClick={handleAdd}
                  >
                    <Plus size={16} strokeWidth={1.8} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={`pdp-cta ${added ? 'is-added' : ''}`}
                  onClick={handleAdd}
                >
                  {added ? (
                    <>
                      <Check size={16} strokeWidth={1.5} />
                      <span>Added to cart</span>
                    </>
                  ) : (
                    <>
                      <Plus size={16} strokeWidth={1.5} />
                      <span>Add to cart</span>
                    </>
                  )}
                </button>
              )}

              <button type="button" className="pdp-bag-link" onClick={() => navigate('/cart')}>
                View bag
              </button>
            </div>

            <ul className="pdp-specs">
              {product.specs.map((spec) => (
                <li key={spec}>{spec}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </main>
  );
}
