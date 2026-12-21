import { SocialIcons } from './SocialIcons';
import { GradientRing3D } from './GradientRing3D';
import { useRouter } from '../context/storeHooks';
import { withBase } from '../lib/basePath';

export function Hero() {
  const { navigate } = useRouter();

  return (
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
          </div>
        </section>

        {/* Right Multi-Category Editorial Showcase (non-overlapping dedicated grid column) */}
        <div className="hero-visual">
          <GradientRing3D layer="back" />
          <div className="hero-watch-container hero-showcase-frame">
            <img
              src={withBase('/hero-collection.jpg')}
              alt="Luxe Store curated collection featuring watches, perfumes, purses, goggles, shoes, and clothing"
              className="hero-watch-img hero-showcase-img"
            />
          </div>
        </div>
      </div>

      {/* Bottom-Left Social Icons */}
      <SocialIcons />
    </main>
  );
}
