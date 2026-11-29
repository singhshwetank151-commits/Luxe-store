import { useEffect, useRef, useState } from 'react';
import './PageLoader.css';

const RAIL_ITEMS = [0, 1, 2, 3, 4];
const CHIP_WIDTHS = [56, 94, 118, 82, 108, 74, 98, 86];
const FEED_CARDS = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * YouTube-style thin red top progress bar that sweeps across the top edge
 * whenever the active route changes.
 */
export function TopProgressBar({ routeKey }) {
  const [phase, setPhase] = useState('idle'); // 'idle' | 'loading' | 'finishing'
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return undefined;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      return undefined;
    }

    setPhase('loading');
    const finishTimer = window.setTimeout(() => setPhase('finishing'), 280);
    const resetTimer = window.setTimeout(() => setPhase('idle'), 560);

    return () => {
      window.clearTimeout(finishTimer);
      window.clearTimeout(resetTimer);
    };
  }, [routeKey]);

  if (phase === 'idle') return null;

  return (
    <div className="yt-topbar" aria-hidden="true">
      <div className={`yt-topbar-fill is-${phase}`} />
    </div>
  );
}

/**
 * YouTube-style loading page: thin crimson top progress bar, clean header shell
 * with pill search bar, collapsed left rail, filter chips, and a 16:9 thumbnail
 * + avatar card skeleton grid. Zero watch artwork.
 */
export function PageLoader({ label = 'Loading Luxe Store', exiting = false }) {
  return (
    <div
      className={`pl-yt-root ${exiting ? 'is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
    >
      <span className="pl-sr-only">{label}</span>

      {/* Signature YouTube thin red top progress bar */}
      <div className="pl-yt-progress" aria-hidden="true">
        <span className={`pl-yt-progress-bar ${exiting ? 'is-complete' : ''}`} />
      </div>

      {/* Top Navigation Bar Shell */}
      <header className="pl-yt-header" aria-hidden="true">
        <div className="pl-yt-header-left">
          <span className="pl-yt-bone pl-yt-menu-icon" />
          <span className="pl-yt-brand">Luxe Store</span>
        </div>

        <div className="pl-yt-search-wrap">
          <div className="pl-yt-search-pill">
            <span className="pl-yt-bone pl-yt-search-input" />
            <span className="pl-yt-bone pl-yt-search-cap" />
          </div>
          <span className="pl-yt-bone pl-yt-circle-sm pl-yt-hide-mobile" />
        </div>

        <div className="pl-yt-header-right">
          <span className="pl-yt-bone pl-yt-circle-sm pl-yt-hide-mobile" />
          <span className="pl-yt-bone pl-yt-circle-sm" />
          <span className="pl-yt-bone pl-yt-avatar-sm" />
        </div>
      </header>

      {/* Main Layout: Left Mini-Rail + Chip Strip + 16:9 Feed Grid */}
      <div className="pl-yt-body" aria-hidden="true">
        <aside className="pl-yt-rail">
          {RAIL_ITEMS.map((item) => (
            <div key={item} className="pl-yt-rail-item">
              <span className="pl-yt-bone pl-yt-rail-icon" />
              <span className="pl-yt-bone pl-yt-rail-label" />
            </div>
          ))}
        </aside>

        <div className="pl-yt-main">
          {/* Category Filter Chips Row */}
          <div className="pl-yt-chips">
            {CHIP_WIDTHS.map((width, idx) => (
              <span
                key={idx}
                className={`pl-yt-bone pl-yt-chip ${idx === 0 ? 'is-active' : ''}`}
                style={{ width: `${width}px` }}
              />
            ))}
          </div>

          {/* 16:9 Card Skeleton Grid */}
          <div className="pl-yt-grid">
            {FEED_CARDS.map((card) => (
              <div key={card} className="pl-yt-card">
                <div className="pl-yt-bone pl-yt-thumb" />
                <div className="pl-yt-card-meta">
                  <span className="pl-yt-bone pl-yt-card-avatar" />
                  <div className="pl-yt-card-lines">
                    <span className="pl-yt-bone pl-yt-line-title" />
                    <span className="pl-yt-bone pl-yt-line-sub" />
                    <span className="pl-yt-bone pl-yt-line-meta" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
