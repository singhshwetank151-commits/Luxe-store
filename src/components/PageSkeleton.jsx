import './PageSkeleton.css';

export function CollectionSkeleton() {
  return (
    <section className="sk-collection" aria-label="Loading collection" aria-busy="true">
      {/* Mobile 2-Column Square Grid Skeleton */}
      <div className="sk-mobile-grid-wrap">
        <div className="sk-mgrid-head">
          <div className="sk-row-between">
            <span className="sk-bone sk-w-80 sk-h-12" />
            <span className="sk-bone sk-w-64 sk-h-12" />
          </div>
          <span className="sk-bone sk-w-220 sk-h-28" />
        </div>

        <div className="sk-pill-row">
          <span className="sk-bone sk-pill sk-w-64" />
          <span className="sk-bone sk-pill sk-w-120" />
          <span className="sk-bone sk-pill sk-w-100" />
          <span className="sk-bone sk-pill sk-w-100" />
        </div>

        <div className="sk-mgrid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="sk-mcard">
              <div className="sk-bone sk-msquare" />
              <div className="sk-mcard-body">
                <span className="sk-bone sk-w-60p sk-h-12" />
                <span className="sk-bone sk-w-90p sk-h-16" />
                <span className="sk-bone sk-w-45p sk-h-16" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Desktop Stage + Right Rail Skeleton */}
      <div className="sk-desktop-stage">
        <div className="sk-stage-center">
          <div className="sk-bone sk-media-square" />
          <div className="sk-stage-btns">
            <span className="sk-bone sk-btn-lg" />
            <span className="sk-bone sk-btn-lg" />
          </div>
        </div>
      </div>

      <aside className="sk-desktop-rail" aria-hidden="true">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="sk-rail-card">
            <div className="sk-bone sk-rail-thumb" />
            <div className="sk-row-between">
              <div className="sk-col sk-gap-6">
                <span className="sk-bone sk-w-140 sk-h-14" />
                <span className="sk-bone sk-w-80 sk-h-12" />
              </div>
              <span className="sk-bone sk-icon-box" />
            </div>
          </div>
        ))}
      </aside>
    </section>
  );
}

export function ProductDetailSkeleton() {
  return (
    <main className="sk-page" aria-label="Loading timepiece details" aria-busy="true">
      <div className="sk-container sk-narrow">
        <span className="sk-bone sk-w-140 sk-h-16 sk-mb-24" />
        <div className="sk-pdp-grid">
          <div className="sk-col sk-gap-12">
            <div className="sk-bone sk-pdp-media" />
            <div className="sk-thumbs">
              <span className="sk-bone sk-thumb" />
              <span className="sk-bone sk-thumb" />
              <span className="sk-bone sk-thumb" />
            </div>
          </div>
          <div className="sk-col sk-gap-14">
            <span className="sk-bone sk-w-120 sk-h-14" />
            <span className="sk-bone sk-w-80p sk-h-36" />
            <span className="sk-bone sk-w-60p sk-h-16" />
            <span className="sk-bone sk-w-120 sk-h-26" />
            <div className="sk-col sk-gap-8 sk-mt-8">
              <span className="sk-bone sk-w-100p sk-h-14" />
              <span className="sk-bone sk-w-90p sk-h-14" />
              <span className="sk-bone sk-w-70p sk-h-14" />
            </div>
            <div className="sk-pill-row sk-mt-8">
              <span className="sk-bone sk-btn-lg" />
              <span className="sk-bone sk-btn-lg" />
            </div>
            <div className="sk-spec-grid sk-mt-12">
              <span className="sk-bone sk-w-80p sk-h-14" />
              <span className="sk-bone sk-w-70p sk-h-14" />
              <span className="sk-bone sk-w-80p sk-h-14" />
              <span className="sk-bone sk-w-70p sk-h-14" />
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

export function CartCheckoutSkeleton() {
  return (
    <main className="sk-page" aria-label="Loading checkout" aria-busy="true">
      <div className="sk-container">
        <span className="sk-bone sk-w-120 sk-h-16 sk-mb-20" />
        <div className="sk-row-between sk-mb-24">
          <div className="sk-col sk-gap-8">
            <span className="sk-bone sk-w-140 sk-h-12" />
            <span className="sk-bone sk-w-220 sk-h-32" />
          </div>
          <div className="sk-pill-row">
            <span className="sk-bone sk-pill sk-w-80" />
            <span className="sk-bone sk-pill sk-w-100" />
            <span className="sk-bone sk-pill sk-w-80" />
          </div>
        </div>

        <div className="sk-two-col">
          <div className="sk-surface sk-col sk-gap-16">
            <span className="sk-bone sk-w-180 sk-h-20" />
            <div className="sk-form-grid">
              <span className="sk-bone sk-input" />
              <span className="sk-bone sk-input" />
              <span className="sk-bone sk-input" />
              <span className="sk-bone sk-input" />
              <span className="sk-bone sk-input sk-span-2" />
            </div>
          </div>

          <div className="sk-surface sk-col sk-gap-16">
            <span className="sk-bone sk-w-140 sk-h-20" />
            <div className="sk-row-between">
              <span className="sk-bone sk-w-140 sk-h-16" />
              <span className="sk-bone sk-w-80 sk-h-16" />
            </div>
            <div className="sk-row-between">
              <span className="sk-bone sk-w-120 sk-h-16" />
              <span className="sk-bone sk-w-80 sk-h-16" />
            </div>
            <span className="sk-bone sk-btn-full" />
          </div>
        </div>
      </div>
    </main>
  );
}

export function AdminSkeleton({ inline = false }) {
  const inner = (
    <div className="sk-col sk-gap-20" aria-label="Loading admin console" aria-busy="true">
      <div className="sk-kpi-grid">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="sk-surface sk-col sk-gap-10">
            <span className="sk-bone sk-w-100 sk-h-12" />
            <span className="sk-bone sk-w-120 sk-h-28" />
            <span className="sk-bone sk-w-140 sk-h-12" />
          </div>
        ))}
      </div>

      <div className="sk-split-grid">
        <div className="sk-surface sk-col sk-gap-14">
          <span className="sk-bone sk-w-160 sk-h-20" />
          <span className="sk-bone sk-w-100p sk-h-16" />
          <span className="sk-bone sk-w-90p sk-h-16" />
          <span className="sk-bone sk-w-80p sk-h-16" />
          <span className="sk-bone sk-w-70p sk-h-16" />
        </div>
        <div className="sk-surface sk-col sk-gap-14">
          <span className="sk-bone sk-w-160 sk-h-20" />
          <span className="sk-bone sk-w-100p sk-h-16" />
          <span className="sk-bone sk-w-90p sk-h-16" />
          <span className="sk-bone sk-w-80p sk-h-16" />
          <span className="sk-bone sk-w-70p sk-h-16" />
        </div>
      </div>
    </div>
  );

  if (inline) return inner;

  return (
    <main className="sk-page">
      <div className="sk-container">
        <div className="sk-row-between sk-mb-24">
          <div className="sk-col sk-gap-8">
            <span className="sk-bone sk-w-120 sk-h-12" />
            <span className="sk-bone sk-w-220 sk-h-32" />
          </div>
          <div className="sk-pill-row">
            <span className="sk-bone sk-btn-sm" />
            <span className="sk-bone sk-btn-sm" />
          </div>
        </div>
        <div className="sk-pill-row sk-mb-24">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="sk-bone sk-pill sk-w-100" />
          ))}
        </div>
        {inner}
      </div>
    </main>
  );
}

export function AuthSkeleton() {
  return (
    <main className="sk-page" aria-label="Loading account" aria-busy="true">
      <div className="sk-auth-shell">
        <div className="sk-surface sk-col sk-gap-16">
          <span className="sk-bone sk-w-120 sk-h-12" />
          <span className="sk-bone sk-w-200 sk-h-30" />
          <span className="sk-bone sk-w-90p sk-h-14" />
          <span className="sk-bone sk-input" />
          <span className="sk-bone sk-input" />
          <span className="sk-bone sk-btn-full" />
        </div>
      </div>
    </main>
  );
}

export function HeroSkeleton() {
  return (
    <main className="sk-page" aria-label="Loading storefront" aria-busy="true">
      <div className="sk-container sk-hero-grid">
        <div className="sk-col sk-gap-16">
          <span className="sk-bone sk-w-160 sk-h-14" />
          <span className="sk-bone sk-w-220 sk-h-56" />
          <span className="sk-bone sk-w-80p sk-h-18" />
          <span className="sk-bone sk-btn-lg sk-mt-8" />
        </div>
        <div className="sk-hero-visual">
          <div className="sk-bone sk-media-square" />
        </div>
      </div>
    </main>
  );
}

export function PageSkeleton({ view = 'home' }) {
  if (view === 'collection' || view === 'categories') return <CollectionSkeleton />;
  if (view === 'product') return <ProductDetailSkeleton />;
  if (view === 'cart' || view === 'checkout') return <CartCheckoutSkeleton />;
  if (view === 'admin') return <AdminSkeleton />;
  if (view === 'signin' || view === 'profile' || view === 'account') return <AuthSkeleton />;
  return <HeroSkeleton />;
}
