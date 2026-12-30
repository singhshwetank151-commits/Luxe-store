import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  Minus,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { openCookieSettingsModal } from '../lib/cookies';
import { ProductCardColorSwatches } from './ColorSwatches';
import { SocialIcons } from './SocialIcons';
import { GradientRing3D } from './GradientRing3D';
import { CATEGORY_EDITORIAL_IMAGES } from '../data/categoryCovers';
import {
  extractCategorySummaries,
  FALLBACK_WATCH_IMAGE,
  findProductVariant,
} from '../data/catalog';
import { getDiscountPercent } from '../lib/inventorySummary';
import { useCart, useCatalog, useRouter } from '../context/storeHooks';
import { withBase } from '../lib/basePath';

function handleHomeImageError(e, fallbackUrl) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') {
    img.src = FALLBACK_WATCH_IMAGE;
    return;
  }
  img.dataset.fallbackApplied = '1';
  img.src = fallbackUrl || FALLBACK_WATCH_IMAGE;
}

export function Hero() {
  const { navigate } = useRouter();
  const { products, loading } = useCatalog();
  const { items, addToCart, updateQuantity, removeFromCart } = useCart();

  const categories = useMemo(() => extractCategorySummaries(products), [products]);
  const featuredProducts = useMemo(() => products.slice(0, 8), [products]);
  const [selectedColorByProd, setSelectedColorByProd] = useState({});

  const getProductCartEntry = (product, activeColor) => {
    const targetVariant = activeColor
      ? findProductVariant(product, { colorSlugOrName: activeColor.slug })
      : null;
    if (targetVariant) {
      const exact = items.find(
        (entry) => entry.productId === product.id && entry.variantId === targetVariant.id
      );
      if (exact) return exact;
    }
    return items.find((entry) => entry.productId === product.id) || null;
  };

  const handleQuickAdd = (e, product, activeColor) => {
    e.stopPropagation();
    const targetVariant = activeColor
      ? findProductVariant(product, { colorSlugOrName: activeColor.slug })
      : null;
    addToCart(product.id, targetVariant?.id);
  };

  const handleQuickDecrement = (e, product, existing) => {
    e.stopPropagation();
    if (!existing) return;
    if (existing.quantity <= 1) {
      removeFromCart(existing.productId, existing.variantId);
    } else {
      updateQuantity(existing.productId, existing.variantId, -1);
    }
  };

  return (
    <div className="home-page">
      <main className="hero-section">
        <div className="hero-grid">
          {/* Left Brand Copy & CTA */}
          <section className="hero-left">
            <p className="hero-eyebrow">Six curated departments</p>
            <h1 className="hero-title">
              <span>Luxe</span>
              <span>Store</span>
            </h1>
            <p className="editorial-text hero-editorial-copy">
              Watches, signature perfumes, leather purses, goggles, shoes, and clothing — curated
              essentials chosen to define your everyday presence.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="shop-now-btn"
                onClick={() => navigate('/categories')}
              >
                Shop collection
              </button>
              <button
                type="button"
                className="shop-secondary-btn"
                onClick={() => navigate('/collection/all')}
              >
                <span>Browse all{products.length > 0 ? ` (${products.length})` : ''}</span>
                <ArrowRight size={15} strokeWidth={1.5} />
              </button>
            </div>
            <div className="hero-trust-row">
              <ShieldCheck size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>Quality inspected · Insured nationwide dispatch · Verified catalog</span>
            </div>
          </section>

          {/* Right Multi-Category Transparent Cutout Showcase (no background box) */}
          <div className="hero-visual">
            <GradientRing3D layer="back" />
            <div className="hero-watch-container">
              <img
                src={withBase('/hero-collection.png')}
                alt="Luxe Store curated collection featuring watches, perfumes, purses, goggles, shoes, and clothing"
                className="hero-watch-img"
              />
            </div>
          </div>
        </div>

        {/* Bottom-Left Social Icons */}
        <SocialIcons />
      </main>

      {/* Shop by Department */}
      {(loading || categories.length > 0) && (
        <section className="home-band home-dept-band" aria-labelledby="home-dept-title">
          <div className="home-band-inner">
            <header className="home-band-head">
              <div>
                <span className="home-band-eyebrow">Browse by department</span>
                <h2 id="home-dept-title" className="home-band-title">
                  Shop by category
                </h2>
              </div>
              <button
                type="button"
                className="home-band-link-btn"
                onClick={() => navigate('/categories')}
              >
                <span>All departments</span>
                <ArrowRight size={15} strokeWidth={1.5} />
              </button>
            </header>

            {loading && categories.length === 0 ? (
              <div className="home-dept-grid" aria-busy="true">
                {Array.from({ length: 4 }, (_, idx) => (
                  <div key={idx} className="home-dept-card is-skeleton">
                    <div className="home-dept-media home-skel-block" />
                    <div className="home-dept-body">
                      <div className="home-skel-line" />
                      <div className="home-skel-line is-short" />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="home-dept-grid">
                {categories.map((cat) => (
                  <article key={cat.slug} className="home-dept-card">
                    <button
                      type="button"
                      className="home-dept-btn"
                      onClick={() => navigate(`/collection/${encodeURIComponent(cat.slug)}`)}
                    >
                      <div className="home-dept-media">
                        <img
                          src={CATEGORY_EDITORIAL_IMAGES[cat.slug] || cat.coverImage}
                          alt={cat.name}
                          className="home-dept-img"
                          loading="lazy"
                          onError={(e) => handleHomeImageError(e, cat.coverImage)}
                        />
                      </div>
                      <div className="home-dept-body">
                        <div className="home-dept-top">
                          <h3 className="home-dept-name">{cat.name}</h3>
                          <ArrowUpRight size={16} strokeWidth={1.5} className="home-dept-arrow" />
                        </div>
                        <p className="home-dept-meta">
                          {cat.formattedMinPrice
                            ? `From ${cat.formattedMinPrice}`
                            : 'Curated selection'}
                          {` · ${cat.count} ${cat.count === 1 ? 'item' : 'items'}`}
                        </p>
                      </div>
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Latest Arrivals Showcase */}
      {featuredProducts.length > 0 && (
        <section className="home-band home-arrivals-band" aria-labelledby="home-arrivals-title">
          <div className="home-band-inner">
            <header className="home-band-head">
              <div>
                <span className="home-band-eyebrow">New in the vault</span>
                <h2 id="home-arrivals-title" className="home-band-title">
                  Latest arrivals
                </h2>
              </div>
              <button
                type="button"
                className="home-band-link-btn"
                onClick={() => navigate('/collection/all')}
              >
                <span>View full collection ({products.length})</span>
                <ArrowRight size={15} strokeWidth={1.5} />
              </button>
            </header>

            <div className="home-arrivals-grid">
              {featuredProducts.map((product) => {
                const colorOpts = product.colorOptions || [];
                const activeColor =
                  (selectedColorByProd[product.id] &&
                    colorOpts.find((c) => c.slug === selectedColorByProd[product.id])) ||
                  colorOpts[0] ||
                  null;
                const cartEntry = getProductCartEntry(product, activeColor);
                const qtyInCart = cartEntry?.quantity || 0;
                const photoCount = Array.isArray(product.images) ? product.images.length : 1;
                const activePrice = activeColor?.price ?? product.price;
                const activeFormattedPrice = activeColor?.formattedPrice || product.formattedPrice;
                const activeOrigPrice = activeColor ? activeColor.originalPrice : product.originalPrice;
                const activeFormattedOrig = activeColor
                  ? activeColor.formattedOriginalPrice
                  : product.formattedOriginalPrice;
                const discountPct = getDiscountPercent(activePrice, activeOrigPrice);
                const cardImage = activeColor?.image || product.image || FALLBACK_WATCH_IMAGE;

                return (
                  <article
                    key={product.id}
                    className="home-prod-card"
                    onClick={() =>
                      navigate(
                        `/product/${encodeURIComponent(product.id)}${
                          activeColor ? `?color=${encodeURIComponent(activeColor.slug)}` : ''
                        }`
                      )
                    }
                  >
                    <div className="home-prod-media">
                      {qtyInCart > 0 ? (
                        <div
                          className="home-prod-qty"
                          role="group"
                          aria-label={`${product.title} quantity in bag`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="home-prod-qty-btn"
                            aria-label={
                              qtyInCart <= 1
                                ? `Remove ${product.title} from bag`
                                : `Decrease ${product.title} quantity`
                            }
                            onClick={(e) => handleQuickDecrement(e, product, cartEntry)}
                          >
                            {qtyInCart <= 1 ? (
                              <Trash2 size={13} strokeWidth={1.5} />
                            ) : (
                              <Minus size={13} strokeWidth={1.5} />
                            )}
                          </button>
                          <span className="home-prod-qty-val">{qtyInCart}</span>
                          <button
                            type="button"
                            className="home-prod-qty-btn"
                            aria-label={`Increase ${product.title} quantity`}
                            onClick={(e) => handleQuickAdd(e, product, activeColor)}
                          >
                            <Plus size={13} strokeWidth={1.5} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="home-prod-add-btn"
                          aria-label={`Add ${product.title} to bag`}
                          onClick={(e) => handleQuickAdd(e, product, activeColor)}
                        >
                          <Plus size={16} strokeWidth={1.5} />
                        </button>
                      )}

                      <img
                        src={cardImage}
                        alt={product.title}
                        className="home-prod-img"
                        loading="lazy"
                        onError={(e) => handleHomeImageError(e, FALLBACK_WATCH_IMAGE)}
                      />
                    </div>

                    <div className="home-prod-body">
                      <ProductCardColorSwatches
                        colors={colorOpts}
                        activeColor={activeColor}
                        productTitle={product.title}
                        onSelectColor={(slug) =>
                          setSelectedColorByProd((prev) => ({ ...prev, [product.id]: slug }))
                        }
                      />
                      <span className="home-prod-meta">
                        {product.brand} · {product.category}
                        {photoCount > 1 ? ` · ${photoCount} photos` : ''}
                        {product.videoUrl ? ' · Video' : ''}
                      </span>
                      <h3 className="home-prod-title">{product.title}</h3>
                      <div className="home-prod-foot">
                        <div className="home-prod-pricing">
                          <span className="home-prod-price">{activeFormattedPrice}</span>
                          {activeFormattedOrig && (
                            <span className="home-prod-orig">{activeFormattedOrig}</span>
                          )}
                          {discountPct > 0 && (
                            <span className="home-prod-off">{discountPct}% off</span>
                          )}
                        </div>
                        <ArrowUpRight size={15} strokeWidth={1.5} className="home-prod-arrow" />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Boutique Footer */}
      <footer className="luxe-footer">
        <div className="luxe-footer-inner">
          <div className="luxe-footer-brand">
            <span className="luxe-footer-logo">Luxe Store</span>
            <p className="luxe-footer-copy">
              Curated luxury watches, perfumes, leather purses, goggles, shoes, and apparel with
              verified dispatch across India.
            </p>
          </div>

          <nav className="luxe-footer-col" aria-label="Storefront links">
            <span className="luxe-footer-heading">Storefront</span>
            <button type="button" onClick={() => navigate('/categories')}>
              Departments
            </button>
            <button type="button" onClick={() => navigate('/collection/all')}>
              All collection
            </button>
            <button type="button" onClick={() => navigate('/cart')}>
              Shopping bag
            </button>
            <button type="button" onClick={() => navigate('/signin')}>
              Account &amp; orders
            </button>
            <button type="button" onClick={openCookieSettingsModal}>
              Cookie settings
            </button>
          </nav>

          <div className="luxe-footer-col">
            <span className="luxe-footer-heading">Concierge</span>
            <a href="https://wa.me/919194125878" target="_blank" rel="noopener noreferrer">
              WhatsApp: +91 91941 25878
            </a>
            <a
              href="https://instagram.com/luxestore_watch"
              target="_blank"
              rel="noopener noreferrer"
            >
              Instagram: @luxestore_watch
            </a>
            <a href="mailto:store@luxestore.rz.pe">store@luxestore.rz.pe</a>
          </div>
        </div>

        <div className="luxe-footer-bottom">
          <span>Luxe Store · Free nationwide shipping on all orders</span>
          <button
            type="button"
            className="luxe-footer-alerts-pill"
            onClick={openCookieSettingsModal}
          >
            <Bell size={13} strokeWidth={1.6} />
            <span>Enable Chrome drop alerts</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
