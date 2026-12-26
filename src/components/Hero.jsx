import { useMemo } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  Images,
  Minus,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { openCookieSettingsModal } from '../lib/cookies';
import { SocialIcons } from './SocialIcons';
import { GradientRing3D } from './GradientRing3D';
import { CATEGORY_EDITORIAL_IMAGES } from '../data/categoryCovers';
import { extractCategorySummaries, FALLBACK_WATCH_IMAGE } from '../data/catalog';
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

  const cartEntryByProductId = useMemo(() => {
    const map = new Map();
    for (const entry of items) {
      if (!map.has(entry.productId)) {
        map.set(entry.productId, entry);
      }
    }
    return map;
  }, [items]);

  const handleQuickAdd = (e, product) => {
    e.stopPropagation();
    addToCart(product.id);
  };

  const handleQuickDecrement = (e, product) => {
    e.stopPropagation();
    const existing = cartEntryByProductId.get(product.id);
    if (!existing) return;
    if (existing.quantity <= 1) {
      removeFromCart(existing.productId, existing.variantId);
    } else {
      updateQuantity(existing.productId, existing.variantId, existing.quantity - 1);
    }
  };

  return (
    <div className="home-page">
      <main className="hero-section">
        <div className="hero-grid">
          {/* Left Brand Copy & CTA */}
          <section className="hero-left">
            <p className="hero-eyebrow">Curated luxury departments</p>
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
                <span className="home-band-eyebrow">Curated departments</span>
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
                        <span className="home-count-badge">
                          {cat.count} {cat.count === 1 ? 'item' : 'items'}
                        </span>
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
                const cartEntry = cartEntryByProductId.get(product.id);
                const qtyInCart = cartEntry?.quantity || 0;
                const photoCount = Array.isArray(product.images) ? product.images.length : 1;
                const discountPct = getDiscountPercent(product.price, product.originalPrice);

                return (
                  <article
                    key={product.id}
                    className="home-prod-card"
                    onClick={() => navigate(`/product/${encodeURIComponent(product.id)}`)}
                  >
                    <div className="home-prod-media">
                      {(photoCount > 1 || product.videoUrl || discountPct > 0) && (
                        <span className="home-prod-media-pill">
                          {discountPct > 0 ? (
                            <span>{discountPct}% off</span>
                          ) : (
                            <>
                              {photoCount > 1 && (
                                <>
                                  <Images size={11} strokeWidth={1.5} />
                                  <span>{photoCount}</span>
                                </>
                              )}
                              {product.videoUrl && (
                                <>
                                  <Play size={10} strokeWidth={1.5} />
                                  <span>Video</span>
                                </>
                              )}
                            </>
                          )}
                        </span>
                      )}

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
                            onClick={(e) => handleQuickDecrement(e, product)}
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
                            onClick={(e) => handleQuickAdd(e, product)}
                          >
                            <Plus size={13} strokeWidth={1.5} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="home-prod-add-btn"
                          aria-label={`Add ${product.title} to bag`}
                          onClick={(e) => handleQuickAdd(e, product)}
                        >
                          <Plus size={16} strokeWidth={1.5} />
                        </button>
                      )}

                      <img
                        src={product.image || FALLBACK_WATCH_IMAGE}
                        alt={product.title}
                        className="home-prod-img"
                        loading="lazy"
                        onError={(e) => handleHomeImageError(e, FALLBACK_WATCH_IMAGE)}
                      />
                    </div>

                    <div className="home-prod-body">
                      <span className="home-prod-meta">
                        {product.brand} · {product.category}
                      </span>
                      <h3 className="home-prod-title">{product.title}</h3>
                      <div className="home-prod-foot">
                        <div className="home-prod-pricing">
                          <span className="home-prod-price">{product.formattedPrice}</span>
                          {product.formattedOriginalPrice && (
                            <span className="home-prod-orig">{product.formattedOriginalPrice}</span>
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
