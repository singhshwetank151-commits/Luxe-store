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
          <p className="hero-eyebrow">Swiss-inspired skeleton horology</p>
          <h1 className="hero-title">
            <span>Luxe</span>
            <span>Store</span>
          </h1>
          <p className="editorial-text hero-editorial-copy">
            Precision on the wrist, presence in the room — curated timepieces, signature
            fragrances, and statement pieces chosen to endure.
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
        </section>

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
    </main>
  );
}
