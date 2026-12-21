import { useMemo } from 'react';
import { ArrowLeft, ArrowUpRight, Layers } from 'lucide-react';
import { extractCategorySummaries, FALLBACK_WATCH_IMAGE } from '../data/catalog';
import { withBase } from '../lib/basePath';
import { useCatalog, useRouter } from '../context/storeHooks';
import './CategoriesPage.css';

const CATEGORY_EDITORIAL_IMAGES = {
  'mens-watches': withBase('/category-covers/mens-watches.jpg'),
  perfumes: withBase('/category-covers/perfumes.jpg'),
  'mens-purses': withBase('/category-covers/mens-purses.jpg'),
  'ladies-purses': withBase('/category-covers/ladies-purses.jpg'),
  goggles: withBase('/category-covers/goggles.jpg'),
  'ladies-watches': withBase('/category-covers/ladies-watches.jpg'),
  shoes: withBase('/category-covers/shoes.jpg'),
  clothing: withBase('/category-covers/clothing.jpg'),
};

function handleCategoryImgError(e, fallbackUrl) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') {
    img.src = FALLBACK_WATCH_IMAGE;
    return;
  }
  img.dataset.fallbackApplied = '1';
  img.src = fallbackUrl || FALLBACK_WATCH_IMAGE;
}

export function CategoriesPage() {
  const { products, loading: catalogLoading } = useCatalog();
  const { navigate } = useRouter();

  const categories = useMemo(() => extractCategorySummaries(products), [products]);

  return (
    <main className="cat-page">
      <div className="cat-container">
        <button type="button" className="cat-back-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} strokeWidth={1.5} />
          <span>Back to home</span>
        </button>

        <header className="cat-header">
          <div>
            <span className="cat-eyebrow">Curated departments</span>
            <h1 className="cat-title">Select a category</h1>
          </div>
          <div className="cat-header-actions">
            <span className="cat-total-pill">
              {products.length} {products.length === 1 ? 'item' : 'items'}
            </span>
            <button
              type="button"
              className="cat-all-btn"
              onClick={() => navigate('/collection/all')}
            >
              <Layers size={15} strokeWidth={1.5} />
              <span>View all items</span>
            </button>
          </div>
        </header>

        {catalogLoading && categories.length === 0 ? (
          <div className="cat-grid" aria-busy="true" aria-label="Loading categories">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="cat-card cat-card-skeleton">
                <div className="cat-media cat-skel-block" />
                <div className="cat-body">
                  <div className="cat-skel-line" />
                  <div className="cat-skel-line is-short" />
                </div>
              </div>
            ))}
          </div>
        ) : categories.length === 0 ? (
          <section className="cat-empty">
            <h2>No categories available yet</h2>
            <p>Check back soon or browse the collection directly.</p>
            <button
              type="button"
              className="cat-all-btn"
              onClick={() => navigate('/collection/all')}
            >
              Open collection
            </button>
          </section>
        ) : (
          <div className="cat-grid">
            {categories.map((cat, idx) => (
              <article
                key={cat.name}
                className="cat-card"
                style={{ '--cat-stagger': idx }}
              >
                <button
                  type="button"
                  className="cat-card-btn"
                  onClick={() => navigate(`/collection/${encodeURIComponent(cat.slug)}`)}
                >
                  <div className="cat-media">
                    <span className="cat-count-badge">
                      {cat.count} {cat.count === 1 ? 'item' : 'items'}
                    </span>
                    <img
                      src={CATEGORY_EDITORIAL_IMAGES[cat.slug] || cat.coverImage}
                      alt={cat.name}
                      className="cat-img"
                      loading={idx < 4 ? 'eager' : 'lazy'}
                      onError={(e) => handleCategoryImgError(e, cat.coverImage)}
                    />
                  </div>

                  <div className="cat-body">
                    <div className="cat-body-top">
                      <h2 className="cat-name">{cat.name}</h2>
                      <span className="cat-arrow" aria-hidden="true">
                        <ArrowUpRight size={17} strokeWidth={1.6} />
                      </span>
                    </div>
                    <p className="cat-meta">
                      {cat.formattedMinPrice ? `From ${cat.formattedMinPrice}` : 'Curated selection'}
                      {cat.brandsPreview.length > 0
                        ? ` · ${cat.brandsPreview.join(', ')}`
                        : ''}
                    </p>
                  </div>
                </button>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
