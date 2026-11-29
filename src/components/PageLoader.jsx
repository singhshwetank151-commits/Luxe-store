import './PageLoader.css';

const MINUTE_TICKS = Array.from({ length: 60 }, (_, idx) => idx * 6);

export function PageLoader({ label = 'Mechanical skeleton atelier', exiting = false }) {
  return (
    <div
      className={`pl-root ${exiting ? 'is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
    >
      {/* Quiet architectural corner registration marks */}
      <span className="pl-corner pl-corner-tl" aria-hidden="true" />
      <span className="pl-corner pl-corner-tr" aria-hidden="true" />
      <span className="pl-corner pl-corner-bl" aria-hidden="true" />
      <span className="pl-corner pl-corner-br" aria-hidden="true" />

      <div className="pl-stage">
        <div className="pl-calibre" aria-hidden="true">
          <svg viewBox="0 0 200 200" className="pl-dial-svg">
            {/* Outer bezel & recessed chapter ring */}
            <circle cx="100" cy="100" r="94" className="pl-bezel-outer" />
            <circle cx="100" cy="100" r="88" className="pl-bezel-inner" />
            <circle cx="100" cy="100" r="74" className="pl-chapter-track" />

            {/* 60-minute calibrated railway track */}
            {MINUTE_TICKS.map((deg, idx) => {
              const isQuarter = idx % 15 === 0;
              const isHour = idx % 5 === 0;
              const y2 = isQuarter ? 22 : isHour ? 20 : 16;
              return (
                <line
                  key={deg}
                  x1="100"
                  y1="12"
                  x2="100"
                  y2={y2}
                  className={
                    isQuarter
                      ? 'pl-tick-quarter'
                      : isHour
                      ? 'pl-tick-hour'
                      : 'pl-tick-minute'
                  }
                  transform={`rotate(${deg} 100 100)`}
                />
              );
            })}

            {/* Roman cardinal indices */}
            <text x="100" y="38" textAnchor="middle" className="pl-numeral">XII</text>
            <text x="166" y="104" textAnchor="middle" className="pl-numeral">III</text>
            <text x="100" y="170" textAnchor="middle" className="pl-numeral">VI</text>
            <text x="34" y="104" textAnchor="middle" className="pl-numeral">IX</text>

            {/* Openworked skeleton bridges */}
            <g className="pl-bridges">
              <circle cx="100" cy="100" r="50" className="pl-bridge-ring" />
              <line x1="56" y1="74" x2="144" y2="126" className="pl-bridge-arm" />
              <line x1="144" y1="74" x2="56" y2="126" className="pl-bridge-arm" />
              <circle cx="100" cy="100" r="24" className="pl-bridge-inner" />
            </g>

            {/* Gently oscillating skeleton balance wheel */}
            <g className="pl-balance-wheel">
              <circle cx="100" cy="100" r="36" className="pl-wheel-rim" />
              <line x1="100" y1="64" x2="100" y2="136" className="pl-wheel-spoke" />
              <line x1="69" y1="82" x2="131" y2="118" className="pl-wheel-spoke" />
              <line x1="131" y1="82" x2="69" y2="118" className="pl-wheel-spoke" />
            </g>

            {/* Calibrated Breguet-style sweep hand */}
            <g className="pl-hand-group">
              <line x1="100" y1="120" x2="100" y2="28" className="pl-hand-needle" />
              <circle cx="100" cy="116" r="3.5" className="pl-hand-counterweight" />
            </g>

            {/* Center ruby jewel bearing */}
            <circle cx="100" cy="100" r="6" className="pl-jewel-bezel" />
            <circle cx="100" cy="100" r="3.2" className="pl-jewel-ruby" />
          </svg>
        </div>

        <div className="pl-copy">
          <span className="pl-brand">Luxe Store</span>
          <div className="pl-ornament" aria-hidden="true">
            <span className="pl-rule" />
            <span className="pl-ruby-dot" />
            <span className="pl-rule" />
          </div>
          <p className="pl-label">{label}</p>
        </div>
      </div>

      <span className="pl-foot" aria-hidden="true">
        Calibre LS-901 · 28,800 vph
      </span>
    </div>
  );
}
