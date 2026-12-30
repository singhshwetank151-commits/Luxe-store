import { FALLBACK_WATCH_IMAGE } from '../data/catalog';

function handleSwatchImgError(e) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_WATCH_IMAGE;
}

export function ProductCardColorSwatches({
  colors = [],
  activeColor = null,
  productTitle = 'product',
  onSelectColor,
}) {
  if (!Array.isArray(colors) || colors.length === 0) return null;

  return (
    <div
      className="luxe-card-swatches"
      role="group"
      aria-label={`Available colours for ${productTitle}`}
      onClick={(e) => e.stopPropagation()}
    >
      {colors.slice(0, 7).map((color) => {
        const isSelected = activeColor?.slug === color.slug;
        return (
          <button
            key={color.slug}
            type="button"
            className={`luxe-card-swatch-btn ${isSelected ? 'is-selected' : ''}`}
            aria-label={`Select ${color.name} colour`}
            aria-pressed={isSelected}
            title={color.name}
            onClick={(e) => {
              e.stopPropagation();
              onSelectColor(color.slug);
            }}
          >
            <span
              className="luxe-card-swatch-fill"
              style={{ backgroundColor: color.hex }}
            />
          </button>
        );
      })}
    </div>
  );
}

export function ProductColorSelector({
  colors = [],
  activeColor = null,
  onSelectColor,
  onImageError = handleSwatchImgError,
}) {
  if (!Array.isArray(colors) || colors.length === 0) return null;

  return (
    <div className="luxe-color-block">
      <span className="luxe-color-heading">
        Colour: <strong>{activeColor?.name}</strong>
      </span>
      <div className="luxe-color-cards" role="radiogroup" aria-label="Product colours">
        {colors.map((color) => {
          const isSelected = activeColor?.slug === color.slug;
          return (
            <button
              key={color.slug}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={`luxe-color-card ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectColor(color.slug)}
            >
              <div className="luxe-color-card-thumb">
                <img src={color.image} alt={color.name} onError={onImageError} />
              </div>
              <div className="luxe-color-card-meta">
                <span className="luxe-color-card-name">
                  <span
                    className="luxe-color-card-dot"
                    style={{ backgroundColor: color.hex }}
                    aria-hidden="true"
                  />
                  <span>{color.name}</span>
                </span>
                <span className="luxe-color-card-price">{color.formattedPrice}</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
