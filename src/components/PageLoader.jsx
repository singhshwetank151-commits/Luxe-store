import './PageLoader.css';

const HOUR_TICKS = Array.from({ length: 12 }, (_, idx) => idx * 30);

export function PageLoader({ label = 'Preparing collection', exiting = false }) {
  return (
    <div
      className={`pl-root ${exiting ? 'is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
    >
      <div className="pl-card">
        <div className="pl-dial" aria-hidden="true">
          <svg viewBox="0 0 120 120" className="pl-dial-svg">
            <circle cx="60" cy="60" r="54" className="pl-ring-outer" />
            <circle cx="60" cy="60" r="46" className="pl-ring-inner" />
            {HOUR_TICKS.map((deg) => (
              <line
                key={deg}
                x1="60"
                y1="10"
                x2="60"
                y2={deg % 90 === 0 ? '18' : '15'}
                className={deg % 90 === 0 ? 'pl-tick-major' : 'pl-tick-minor'}
                transform={`rotate(${deg} 60 60)`}
              />
            ))}
            <g className="pl-hand-group">
              <line x1="60" y1="66" x2="60" y2="20" className="pl-hand" />
            </g>
            <circle cx="60" cy="60" r="3.5" className="pl-pin" />
          </svg>
        </div>

        <span className="pl-brand">Luxe Store</span>
        <p className="pl-label">{label}</p>

        <div className="pl-track" aria-hidden="true">
          <div className="pl-bar" />
        </div>
      </div>
    </div>
  );
}
