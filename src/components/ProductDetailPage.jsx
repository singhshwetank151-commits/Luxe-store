import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Minus, Play, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import {
  FALLBACK_WATCH_IMAGE,
  findProductVariant,
  getDefaultVariant,
  getProductById,
  resolveColorGalleryImages,
} from '../data/catalog';
import { getDiscountPercent } from '../lib/inventorySummary';
import { useCart, useCatalog, useRouter } from '../context/storeHooks';
import { flushProductViewDuration, trackProductEvent } from '../lib/analytics';
import { useHorizontalSwipe } from '../hooks/useHorizontalSwipe';
import { ProductColorSelector } from './ColorSwatches';
import { ProductVideoPlayer } from './ProductVideoPlayer';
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
  const colorOptions = useMemo(() => product?.colorOptions || [], [product?.colorOptions]);
  const sizeOptions = useMemo(() => product?.sizeOptions || [], [product?.sizeOptions]);
  const initialQueryColor = useMemo(() => {
    if (typeof window === 'undefined') return '';
    try {
      return new URLSearchParams(window.location.search).get('color') || '';
    } catch {
      return '';
    }
  }, [productId]);

  const [selectedColorSlug, setSelectedColorSlug] = useState('');
  const [selectedSizeValue, setSelectedSizeValue] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState(defaultVariant?.id || '');
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [added, setAdded] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const trackedSlidesRef = useRef(new Set());

  const activeColor = useMemo(() => {
    if (colorOptions.length === 0) return null;
    const picked = selectedColorSlug || initialQueryColor;
    if (picked) {
      const matched = colorOptions.find(
        (c) => c.slug === picked || c.name.toLowerCase() === picked.toLowerCase()
      );
      if (matched) return matched;
    }
    return colorOptions[0];
  }, [colorOptions, selectedColorSlug, initialQueryColor]);

  const activeSizeValue = useMemo(() => {
    if (sizeOptions.length === 0) return '';
    if (selectedSizeValue && sizeOptions.includes(selectedSizeValue)) {
      return selectedSizeValue;
    }
    return defaultVariant?.optionValue || defaultVariant?.size || sizeOptions[0] || '';
  }, [sizeOptions, selectedSizeValue, defaultVariant?.optionValue, defaultVariant?.size]);

  const activeVariantId = useMemo(() => {
    if (!product) return '';
    if (colorOptions.length > 0 || sizeOptions.length > 0) {
      const resolved = findProductVariant(product, {
        colorSlugOrName: activeColor?.slug || '',
        sizeOrOptionValue: activeSizeValue,
      });
      if (resolved?.id) return resolved.id;
    }
    return (
      (product?.variants?.some((v) => v.id === selectedVariantId) ? selectedVariantId : '') ||
      defaultVariant?.id ||
      ''
    );
  }, [
    product,
    colorOptions.length,
    sizeOptions.length,
    activeColor?.slug,
    activeSizeValue,
    selectedVariantId,
    defaultVariant?.id,
  ]);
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

    trackedSlidesRef.current.clear();

    trackProductEvent(product, 'product_view', {
      slides_count: Array.isArray(product.images) ? product.images.length : 1,
      has_video: Boolean(product.videoUrl),
    }).then((id) => {
      if (!cancelled) {
        viewId = id;
      }
    });

    const heartbeatId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        flush();
      }
    }, 10000);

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
      window.clearInterval(heartbeatId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [product]);

  const galleryImages = useMemo(() => {
    if (!product) return [];
    return resolveColorGalleryImages(product, activeColor);
  }, [product, activeColor]);

  const mediaSlides = useMemo(() => {
    const slides = galleryImages.map((url) => ({ type: 'image', url }));
    if (product?.videoUrl) {
      slides.push({ type: 'video', url: product.videoUrl });
    }
    return slides;
  }, [galleryImages, product?.videoUrl]);

  const parsedSpecs = useMemo(() => {
    const list = Array.isArray(product?.specs) ? product.specs : [];
    return list.map((raw) => {
      const text = String(raw || '').trim();
      const idx = text.indexOf(':');
      if (idx > 0 && idx < 42) {
        return {
          raw: text,
          label: text.slice(0, idx).trim(),
          value: text.slice(idx + 1).trim(),
        };
      }
      return { raw: text, label: '', value: text };
    });
  }, [product?.specs]);

  const hasLongDescription = String(product?.description || '').length > 220;

  const stepImage = useCallback(
    (delta) => {
      if (mediaSlides.length <= 1) return;
      setActiveImageIndex(
        (prev) => (prev + delta + mediaSlides.length) % mediaSlides.length
      );
    },
    [mediaSlides.length]
  );

  const handleNextSlide = useCallback(() => stepImage(1), [stepImage]);
  const handlePrevSlide = useCallback(() => stepImage(-1), [stepImage]);

  const swipe = useHorizontalSwipe({
    enabled: mediaSlides.length > 1,
    onNext: handleNextSlide,
    onPrev: handlePrevSlide,
  });

  const safeImageIndex =
    mediaSlides.length > 0 ? Math.min(activeImageIndex, mediaSlides.length - 1) : 0;
  const hasMultipleSlides = mediaSlides.length > 1;

  useEffect(() => {
    if (!product || safeImageIndex <= 0) return;
    const key = `${product.id}:${safeImageIndex}`;
    if (trackedSlidesRef.current.has(key)) return;
    trackedSlidesRef.current.add(key);
    const activeSlide = mediaSlides[safeImageIndex];
    trackProductEvent(product, 'media_interact', {
      slide_index: safeImageIndex + 1,
      total_slides: mediaSlides.length,
      media_type: activeSlide?.type || 'image',
    });
  }, [product, safeImageIndex, mediaSlides]);

  if (!product && catalogLoading) {
    return <ProductDetailSkeleton />;
  }

  if (!product) {
    return (
      <main className="pdp-page">
        <div className="pdp-not-found">
          <h1>Product not found</h1>
          <button type="button" className="pdp-back-btn" onClick={() => navigate('/collection')}>
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Back to collection</span>
          </button>
        </div>
      </main>
    );
  }

  const handleAdd = () => {
    const res = addToCart(product.id, activeVariantId);
    if (res.ok) {
      setAdded(true);
      window.setTimeout(() => setAdded(false), 1500);
    }
  };

  const handleBuyNow = () => {
    if (!cartEntry) {
      const res = addToCart(product.id, activeVariantId);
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
              {...swipe.handlers}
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
              <div className="pdp-carousel-viewport">
                <div
                  className={`pdp-carousel-track ${swipe.isDragging ? 'is-dragging' : ''}`}
                  style={{
                    transform: `translate3d(calc(-${safeImageIndex * 100}% + ${swipe.dragOffsetX}px), 0, 0)`,
                  }}
                >
                  {(mediaSlides.length > 0
                    ? mediaSlides
                    : [{ type: 'image', url: product.image || FALLBACK_WATCH_IMAGE }]
                  ).map((slide, idx) => (
                    <div
                      key={`${slide.type}-${slide.url}-${idx}`}
                      className="pdp-carousel-slide"
                    >
                      {slide.type === 'video' ? (
                        <ProductVideoPlayer
                          src={slide.url}
                          poster={product.image || undefined}
                          active={idx === safeImageIndex}
                          className="pdp-video"
                          title={`${product.title} product video`}
                        />
                      ) : (
                        <img
                          src={slide.url}
                          alt={`${product.title}${hasMultipleSlides ? ` — media ${idx + 1} of ${mediaSlides.length}` : ''}`}
                          className="pdp-img"
                          draggable={false}
                          onError={handleWatchImgError}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>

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
                    aria-label={slide.type === 'video' ? 'Play product video' : `View photo ${idx + 1}`}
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
            <div className="pdp-top-meta">
              <span className="pdp-category">{product.subtitle || product.category}</span>
              <div className="pdp-price-wrap">
                <p className="pdp-price">
                  {activeColor?.formattedPrice || product.formattedPrice}
                </p>
                {(activeColor ? activeColor.formattedOriginalPrice : product.formattedOriginalPrice) && (
                  <>
                    <span className="pdp-orig-price">
                      {activeColor ? activeColor.formattedOriginalPrice : product.formattedOriginalPrice}
                    </span>
                    {getDiscountPercent(
                      activeColor?.price ?? product.price,
                      activeColor ? activeColor.originalPrice : product.originalPrice
                    ) > 0 && (
                      <span className="pdp-discount-pill">
                        Save{' '}
                        {getDiscountPercent(
                          activeColor?.price ?? product.price,
                          activeColor ? activeColor.originalPrice : product.originalPrice
                        )}
                        %
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
            <h1 className="pdp-title">{product.title}</h1>
            <div className="pdp-stock-row">
              <span
                className={`pdp-stock-badge ${
                  product.stockStatus === 'out_of_stock' || product.stockQuantity === 0
                    ? 'is-out'
                    : 'is-in'
                }`}
              >
                {product.stockStatus === 'out_of_stock' || product.stockQuantity === 0
                  ? 'Sold out'
                  : product.stockQuantity !== null && product.stockQuantity <= 3
                  ? `Only ${product.stockQuantity} left in stock`
                  : 'In stock · Ready for insured dispatch'}
              </span>
            </div>

            <div className="pdp-desc-wrap">
              <p className={`pdp-description ${hasLongDescription && !descExpanded ? 'is-clamped' : ''}`}>
                {product.description}
              </p>
              {hasLongDescription && (
                <button
                  type="button"
                  className="pdp-desc-toggle"
                  onClick={() => setDescExpanded((prev) => !prev)}
                >
                  {descExpanded ? 'Show less' : 'Read full description'}
                </button>
              )}
            </div>

            <ProductColorSelector
              colors={colorOptions}
              activeColor={activeColor}
              onSelectColor={(slug) => {
                setSelectedColorSlug(slug);
                setActiveImageIndex(0);
              }}
              onImageError={handleWatchImgError}
            />

            {sizeOptions.length > 0 ? (
              <div className="pdp-variants">
                <span className="pdp-label">
                  {product.variantLabel || (product.isShoe ? 'Select Size (EU / UK)' : 'Select Size')}
                  {activeSizeValue ? `: ${activeSizeValue}` : ''}
                </span>
                <div
                  className="pdp-variant-list"
                  role="radiogroup"
                  aria-label={product.variantLabel || 'Product options'}
                >
                  {sizeOptions.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={activeSizeValue === opt}
                      className={`pdp-variant-btn ${activeSizeValue === opt ? 'is-selected' : ''}`}
                      onClick={() => setSelectedSizeValue(opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ) : colorOptions.length === 0 && product.variants?.length > 0 ? (
              <div className="pdp-variants">
                <span className="pdp-label">
                  {product.variantLabel || (product.isShoe ? 'Select Size (EU / UK)' : 'Edition / Details')}
                </span>
                <div
                  className="pdp-variant-list"
                  role="radiogroup"
                  aria-label={product.variantLabel || 'Product options'}
                >
                  {product.variants.map((variant) => (
                    <button
                      key={variant.id}
                      type="button"
                      role="radio"
                      aria-checked={activeVariantId === variant.id}
                      className={`pdp-variant-btn ${activeVariantId === variant.id ? 'is-selected' : ''}`}
                      onClick={() => setSelectedVariantId(variant.id)}
                    >
                      {variant.optionValue || variant.size || variant.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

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

            {parsedSpecs.length > 0 && (
              <section className="pdp-specs-section" aria-label="Product specifications">
                <h2 className="pdp-specs-heading">Specifications</h2>
                <dl className="pdp-specs-grid">
                  {parsedSpecs.map((spec) => (
                    <div key={spec.raw} className="pdp-spec-tile">
                      {spec.label ? (
                        <>
                          <dt className="pdp-spec-label">{spec.label}</dt>
                          <dd className="pdp-spec-value">{spec.value}</dd>
                        </>
                      ) : (
                        <dd className="pdp-spec-value">{spec.value}</dd>
                      )}
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
