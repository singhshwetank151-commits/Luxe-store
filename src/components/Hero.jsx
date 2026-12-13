import { SocialIcons } from './SocialIcons';
import { GradientRing3D } from './GradientRing3D';
import { useRouter } from '../context/storeHooks';
import { withBase } from '../lib/basePath';

const CRAFT_PILLARS = [
  {
    title: 'Openworked Calibre Architecture',
    body: 'Skeletonized automatic movements expose every gear train, escapement bridge, and balance wheel through a clear sapphire display caseback.',
  },
  {
    title: '316L Steel, Titanium & 18K Gold PVD',
    body: 'Cases and integrated bracelets are milled from marine-grade 316L stainless steel, featherweight titanium, or warm 18K gold PVD with scratch-resistant sapphire glass.',
  },
  {
    title: 'Regulated & Covered for Two Years',
    body: 'Each wristwatch is accuracy-tested and pressure-checked before insured courier dispatch across India, backed by our 2-year mechanical warranty.',
  },
];

export function Hero() {
  const { navigate } = useRouter();

  return (
    <main className="home-main">
      <section className="hero-section">
        <div className="hero-grid">
          {/* Left Brand Copy & CTA */}
          <div className="hero-left">
            <p className="hero-eyebrow">Swiss-inspired skeleton horology</p>
            <h1 className="hero-title">
              <span>Luxe</span>
              <span>Store</span>
            </h1>
            <p className="editorial-text hero-editorial-copy">
              Openworked mechanical chronographs in 316L steel, titanium, and 18K gold PVD —
              backed by our 2-year mechanical warranty.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="shop-now-btn"
                onClick={() => navigate('/collection')}
              >
                Shop collection
              </button>
            </div>
          </div>

          {/* Right Centerpiece Watch Stage (non-overlapping dedicated grid column) */}
          <div className="hero-visual">
            <GradientRing3D layer="back" />
            <div className="hero-watch-container">
              <img
                src={withBase('/watch.png')}
                alt="Silver mechanical skeleton chronograph luxury wristwatch"
                className="hero-watch-img"
              />
            </div>
          </div>
        </div>

        {/* Bottom-Left Social Icons */}
        <SocialIcons />
      </section>

      <section className="home-editorial" aria-labelledby="craft-heading">
        <div className="home-editorial-inner">
          <div className="home-section-head">
            <span className="home-section-eyebrow">Horology</span>
            <h2 id="craft-heading" className="home-section-title">
              Horological craftsmanship in every frame
            </h2>
          </div>

          <div className="home-pillars">
            {CRAFT_PILLARS.map((pillar) => (
              <article key={pillar.title} className="home-pillar-card">
                <h3 className="home-pillar-title">{pillar.title}</h3>
                <p className="home-pillar-copy">{pillar.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="home-editorial home-atelier-note" aria-labelledby="atelier-heading">
        <div className="home-editorial-inner home-atelier-grid">
          <div>
            <span className="home-section-eyebrow">The Atelier</span>
            <h2 id="atelier-heading" className="home-section-title">
              Designed for collectors seeking mechanical transparency
            </h2>
          </div>
          <div className="home-atelier-copy">
            <p>
              Luxe Store curates small-batch skeleton chronographs and exhibition wristwatches for
              enthusiasts who value mechanical depth over disposable fashion quartz. Every case,
              bezel, and articulated bracelet link is finished for balanced weight on the wrist.
            </p>
            <p>
              Orders include direct verification prior to dispatch, transparent INR pricing, and
              dedicated after-sales guidance. Explore our latest releases in the collection or connect
              with concierge support via WhatsApp or email at{' '}
              <a href="mailto:store@luxestore.rz.pe">store@luxestore.rz.pe</a>.
            </p>
          </div>
        </div>
      </section>

      <footer className="home-footer">
        <div className="home-footer-inner">
          <span className="home-footer-brand">Luxe Store</span>
          <nav className="home-footer-links" aria-label="Footer navigation">
            <a
              href={withBase('/collection')}
              onClick={(e) => {
                e.preventDefault();
                navigate('/collection');
              }}
            >
              Collection
            </a>
            <a
              href="https://www.instagram.com/luxestore_watch/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Instagram (@luxestore_watch)
            </a>
            <a href="mailto:store@luxestore.rz.pe">store@luxestore.rz.pe</a>
            <a href="tel:+919194125878">+91 91941 25878</a>
          </nav>
        </div>
      </footer>
    </main>
  );
}
