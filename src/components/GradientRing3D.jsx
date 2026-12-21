export function GradientRing3D({ layer }) {
  // Calm architectural concentric frame behind the editorial hero visual
  if (layer === 'front') return null;

  return (
    <div className="ring-3d-layer ring-3d-back" aria-hidden="true">
      <svg
        className="ring-3d-svg"
        viewBox="0 0 560 560"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle
          cx="280"
          cy="280"
          r="254"
          stroke="rgba(255, 240, 220, 0.08)"
          strokeWidth="1"
        />
        <circle
          cx="280"
          cy="280"
          r="214"
          stroke="rgba(255, 240, 220, 0.06)"
          strokeWidth="1"
          strokeDasharray="3 8"
        />
        <circle
          cx="280"
          cy="280"
          r="164"
          stroke="rgba(255, 240, 220, 0.05)"
          strokeWidth="1"
        />
      </svg>
    </div>
  );
}
