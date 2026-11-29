import { withBase } from '../lib/basePath.js';
import { formatInr } from '../lib/currency.js';

export const STORE_WARRANTY_COPY = '2-year mechanical warranty';
export const MIN_STOREFRONT_WATCH_PRICE_INR = 5000;
export const FALLBACK_WATCH_IMAGE = withBase('/products/watch-silver-skeleton.png');

const DISALLOWED_CATEGORY_PATTERNS = [
  /perfume/i,
  /fragrance/i,
  /cologne/i,
  /attar/i,
  /eau\s+de/i,
  /goggles?/i,
  /sunglass/i,
  /eyewear/i,
  /shades/i,
  /purses?/i,
  /wallets?/i,
  /handbags?/i,
  /clutch/i,
  /belts?/i,
  /footwear/i,
  /shoes?/i,
  /sneakers?/i,
];

const DISALLOWED_LISTING_PATTERNS = [
  /\bmasserati\b/i,
  /\bmaserati\b/i,
  /\brolex\b/i,
  /\bpatek\b/i,
  /\baudemars\b/i,
  /\bhublot\b/i,
  /\bomega\b/i,
  /\btissot\b/i,
  /\bfossil\b/i,
  /\barmani\b/i,
  /\bgucci\b/i,
  /\brado\b/i,
  /\bcartier\b/i,
  /\btag\s*heuer\b/i,
  /\bcasio\b/i,
  /\bg-?shock\b/i,
  /\bdiesel\b/i,
  /\bmichael\s*kors\b/i,
  /\btommy\b/i,
  /\bversace\b/i,
  /\bdior\b/i,
  /\bchanel\b/i,
  /\bcreed\b/i,
  /\btom\s*ford\b/i,
  /\blattafa\b/i,
  /\bafnan\b/i,
  /\barmaf\b/i,
  /\bfirst\s*copy\b/i,
  /\b1st\s*copy\b/i,
  /\bmaster\s*copy\b/i,
  /\breplica\b/i,
];

export function normalizeCatalogCopy(text) {
  return String(text || '')
    .replace(/\bMasserati\b/gi, 'Maserati')
    .replace(/\b18K\s+Solid\s+Yellow\s+Gold\b/gi, '18K Gold PVD 316L Steel')
    .replace(/\bsolid\s+18K\s+yellow\s+gold\b/gi, '18K yellow-gold PVD over 316L stainless steel')
    .replace(/\b5[\s-]*year\s+(international\s+)?warranty\b/gi, '2-year mechanical warranty')
    .replace(/\b2[\s-]*yr\.?\s+warranty\b/gi, '2-year mechanical warranty')
    .trim();
}

export function buildCleanEditionLabel(shortDescription, fallback = 'Standard Edition') {
  const cleaned = normalizeCatalogCopy(shortDescription)
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;

  // Prefer extracting an explicit case-size + finish phrase when short_description is a long sentence
  const sizeMatch = cleaned.match(/\b(\d{2}\s*mm(?:\s+[A-Za-z0-9/&-]+){0,3})/i);
  if (sizeMatch && sizeMatch[1].length <= 36) {
    return sizeMatch[1].trim();
  }

  if (cleaned.length <= 34) {
    return cleaned;
  }

  // Never chop mid-word: take complete words up to 34 chars
  const words = cleaned.split(' ');
  let out = '';
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > 34) break;
    out = next;
  }
  return out || fallback;
}

export function isEligibleStorefrontProduct(row) {
  if (!row || !row.id) return false;
  if (row.status && row.status !== 'active') return false;

  const price = Number(row.selling_price ?? row.price ?? 0);
  if (!Number.isFinite(price) || price < MIN_STOREFRONT_WATCH_PRICE_INR) {
    return false;
  }

  const categoryName = String(row.categories?.name || row.category || '').trim();
  const haystack = [
    row.name,
    row.title,
    row.brand,
    row.slug,
    categoryName,
    row.short_description,
  ]
    .filter(Boolean)
    .join(' ');

  if (DISALLOWED_CATEGORY_PATTERNS.some((re) => re.test(categoryName) || re.test(haystack))) {
    return false;
  }
  if (DISALLOWED_LISTING_PATTERNS.some((re) => re.test(haystack))) {
    return false;
  }

  const hasValidMainImage = Boolean(
    String(row.main_image_url || '').trim() ||
      (Array.isArray(row.product_images) &&
        row.product_images.some((img) => String(img?.image_url || '').trim()))
  );
  if (!hasValidMainImage) {
    return false;
  }

  return true;
}

export const PRODUCTS = [
  {
    id: 'chronograph-silver-skeleton',
    slug: 'sovereign-silver-skeleton-chronograph',
    title: 'Sovereign Silver Skeleton',
    subtitle: '41mm Brushed 316L Steel Mechanical Chronograph',
    category: 'Mechanical Skeleton',
    price: 14800,
    formattedPrice: formatInr(14800),
    image: withBase('/products/watch-silver-skeleton.png'),
    description:
      'Hand-finished 316L brushed stainless-steel case framing an open-worked calibre with column-wheel chronograph architecture, luminous indices, and integrated link bracelet.',
    specs: [
      'Calibre LS-901 Automatic',
      '72-Hour Power Reserve',
      'Sapphire Crystal Caseback',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'silver-41', label: '41mm Brushed Steel', available: true },
      { id: 'silver-39', label: '39mm Brushed Steel', available: true },
    ],
  },
  {
    id: 'chronograph-tachymeter-macro',
    slug: 'monarch-tachymeter-chronograph',
    title: 'Monarch Tachymeter Steel',
    subtitle: '42mm Fluted Bezel Mechanical Chronograph',
    category: 'Chronographs',
    price: 16200,
    formattedPrice: formatInr(16200),
    image: withBase('/products/watch-chronograph-macro.png'),
    description:
      'Precision-milled notched tachymeter bezel paired with a multi-layered matte obsidian dial, gunmetal guilloche subdials, and solid H-link steel bracelet.',
    specs: [
      'Calibre LS-940 Chrono',
      'Notched Steel Bezel',
      'Triple Subdial Layout',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'monarch-42', label: '42mm Obsidian Dial', available: true },
      { id: 'monarch-40', label: '40mm Obsidian Dial', available: true },
    ],
  },
  {
    id: 'chronograph-gold-skeleton',
    slug: 'aurelia-18k-gold-skeleton',
    title: 'Aurelia Gold PVD Skeleton',
    subtitle: '41mm 18K Gold-Plated 316L Mechanical Chronograph',
    category: 'Gold PVD Editions',
    price: 32500,
    formattedPrice: formatInr(32500),
    image: withBase('/products/watch-gold-skeleton.png'),
    description:
      'Finished in warm 18K yellow-gold PVD over 316L stainless steel with satin-brushed bracelet links and hand-bevelled skeletonized bridges revealing the twin-barrel escapement.',
    specs: [
      '18K Gold PVD 316L Steel',
      'Calibre LS-980 Skeleton',
      '68-Hour Power Reserve',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'gold-41', label: '41mm 18K Gold PVD', available: true },
    ],
  },
  {
    id: 'chronograph-rosegold-skeleton',
    slug: 'rose-atelier-chronograph',
    title: 'Rose Atelier Chronograph',
    subtitle: '40mm 18K Rose-Gold PVD Openworked Edition',
    category: 'Gold PVD Editions',
    price: 29900,
    formattedPrice: formatInr(29900),
    image: withBase('/products/watch-rosegold-skeleton.png'),
    description:
      'Warm 18K rose-gold PVD finish over 316L steel housing an architectural skeleton movement with anthracite chronograph counters and articulated fold-over deployment clasp.',
    specs: [
      '18K Rose-Gold PVD Case',
      'Column-Wheel Chrono',
      'Anti-Reflective Sapphire',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'rose-40', label: '40mm Rose-Gold PVD', available: true },
    ],
  },
  {
    id: 'chronograph-obsidian-skeleton',
    slug: 'nocturne-obsidian-pvd',
    title: 'Nocturne Obsidian PVD',
    subtitle: '41mm Titanium & Obsidian PVD Skeleton',
    category: 'Limited Editions',
    price: 18400,
    formattedPrice: formatInr(18400),
    image: withBase('/products/watch-obsidian-skeleton.png'),
    description:
      'Micro-blasted grade-5 titanium finished in deep obsidian PVD, contrasted by exposed rhodium-plated gear trains and Super-LumiNova baton hands.',
    specs: [
      'Grade-5 Titanium PVD',
      'Openworked Calibre',
      '70-Hour Reserve',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'obsidian-41', label: '41mm Obsidian PVD', available: true },
    ],
  },
  {
    id: 'chronograph-burgundy-edition',
    slug: 'maison-burgundy-bezel-edition',
    title: 'Maison Burgundy Edition',
    subtitle: '41mm Crimson Ceramic Bezel Chronograph',
    category: 'Runway Exclusives',
    price: 21600,
    formattedPrice: formatInr(21600),
    image: withBase('/products/watch-burgundy-skeleton.png'),
    description:
      'Signature Luxe Store runway exclusive pairing a deep crimson-burgundy ceramic tachymeter bezel with brushed stainless steel and an open-heart skeleton dial.',
    specs: [
      'Crimson Ceramic Bezel',
      'Calibre LS-915 Skeleton',
      'Numbered Runway Piece',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'burgundy-41', label: '41mm Crimson / Steel', available: true },
    ],
  },
  {
    id: 'chronograph-twotone-skeleton',
    slug: 'imperial-two-tone-skeleton',
    title: 'Imperial Two-Tone Gold',
    subtitle: '41mm Steel & 18K Gold PVD Center-Link Chronograph',
    category: 'Gold PVD Editions',
    price: 24900,
    formattedPrice: formatInr(24900),
    image: withBase('/products/watch-twotone-skeleton.png'),
    description:
      'Brushed 316L stainless steel paired with 18K gold-PVD center links, fluted pushers, and tachymeter bezel framing an open-worked skeleton movement.',
    specs: [
      'Steel & 18K Gold PVD Bracelet',
      'Calibre LS-930 Chrono',
      '72-Hour Reserve',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'twotone-41', label: '41mm Two-Tone PVD', available: true },
    ],
  },
  {
    id: 'movement-heritage-calibre',
    slug: 'heritage-calibre-pocket-desk-piece',
    title: 'Heritage Openworked Calibre',
    subtitle: '39mm Exposed Movement Collector Edition',
    category: 'Haute Horlogerie',
    price: 24200,
    formattedPrice: formatInr(24200),
    image: withBase('/products/watch-movement-dial.png'),
    description:
      'Focused horological showcase highlighting hand-engraved skeletonized bridges, ruby jewel bearings, and exposed mainspring barrel architecture.',
    specs: [
      'Hand-Finished Bridges',
      '28,800 vph Frequency',
      'Ruby Jewel Bearings',
      '2-Year Mechanical Warranty',
    ],
    variants: [
      { id: 'heritage-39', label: '39mm Collector Case', available: true },
    ],
  },
];

let liveCatalogProducts = [];

export function mapSupabaseProduct(row) {
  if (!row || !row.id) return null;
  const price = Number(row.selling_price || 0);
  const originalPrice =
    row.original_price !== null && row.original_price !== undefined
      ? Number(row.original_price)
      : null;
  const inventoryEntry = Array.isArray(row.inventory) ? row.inventory[0] : row.inventory;
  const stockQuantity =
    inventoryEntry && typeof inventoryEntry.available_quantity === 'number'
      ? inventoryEntry.available_quantity
      : null;
  const stockStatus = inventoryEntry?.stock_status || 'in_stock';
  const categoryName =
    normalizeCatalogCopy(
      row.categories?.name ||
        (typeof row.category === 'string' && row.category.trim()) ||
        'Timepieces'
    ) || 'Timepieces';
  const specs = Array.isArray(row.product_specifications)
    ? [...row.product_specifications]
        .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
        .map((s) =>
          normalizeCatalogCopy(
            s.spec_key && s.spec_value ? `${s.spec_key}: ${s.spec_value}` : s.spec_value || s.spec_key
          )
        )
        .filter(Boolean)
    : [];

  const slug = row.slug || String(row.id);
  const sku = row.sku || slug.toUpperCase();
  const isAvailable = stockStatus !== 'out_of_stock' && (stockQuantity === null || stockQuantity > 0);
  const galleryRows = Array.isArray(row.product_images)
    ? [...row.product_images].sort((a, b) => {
        if (Boolean(b.is_primary) !== Boolean(a.is_primary)) {
          return b.is_primary ? 1 : -1;
        }
        return (a.display_order ?? 0) - (b.display_order ?? 0);
      })
    : [];
  const orderedImages = [];
  const seenUrls = new Set();
  for (const img of galleryRows) {
    const u = String(img?.image_url || '').trim();
    if (u && !seenUrls.has(u)) {
      seenUrls.add(u);
      orderedImages.push(u);
    }
  }
  const mainUrl = String(row.main_image_url || '').trim();
  if (mainUrl && !seenUrls.has(mainUrl)) {
    orderedImages.unshift(mainUrl);
  }
  const primaryImage = orderedImages[0] || FALLBACK_WATCH_IMAGE;
  const images = orderedImages.length > 0 ? orderedImages : [primaryImage];
  const cleanTitle = normalizeCatalogCopy(row.name || 'Untitled Timepiece');
  const cleanBrand = normalizeCatalogCopy(row.brand || 'Luxe Store');

  return {
    id: String(row.id),
    dbId: String(row.id),
    slug,
    sku,
    title: cleanTitle,
    subtitle: cleanBrand ? `${cleanBrand} · ${categoryName}` : categoryName,
    brand: cleanBrand,
    category: categoryName,
    categoryId: row.category_id || null,
    price,
    originalPrice,
    formattedPrice: formatInr(price),
    formattedOriginalPrice:
      originalPrice && originalPrice > price ? formatInr(originalPrice) : null,
    image: primaryImage,
    images,
    description: normalizeCatalogCopy(
      row.full_description ||
        row.short_description ||
        'Precision-crafted mechanical timepiece from the Luxe Store collection.'
    ),
    shortDescription: normalizeCatalogCopy(row.short_description || ''),
    specs:
      specs.length > 0
        ? specs
        : ['Mechanical Movement', 'Sapphire Crystal', 'Authenticity Certificate', '2-Year Mechanical Warranty'],
    variants: [
      {
        id: sku,
        label: buildCleanEditionLabel(row.short_description, 'Standard Edition'),
        available: isAvailable,
      },
    ],
    stockQuantity,
    stockStatus,
    status: row.status || 'active',
    source: 'supabase',
  };
}

export function mergeCatalogProducts(liveRows = []) {
  const mappedLive = (Array.isArray(liveRows) ? liveRows : [])
    .filter(isEligibleStorefrontProduct)
    .map(mapSupabaseProduct)
    .filter(Boolean);

  if (mappedLive.length === 0) {
    return PRODUCTS;
  }

  const liveSlugs = new Set(mappedLive.map((p) => p.slug.toLowerCase()));
  const liveIds = new Set(mappedLive.map((p) => p.id.toLowerCase()));
  const fallbackStatic = PRODUCTS.filter(
    (p) => !liveSlugs.has(p.slug.toLowerCase()) && !liveIds.has(p.id.toLowerCase())
  );

  return [...mappedLive, ...fallbackStatic];
}

export function setLiveCatalogProducts(liveRows = []) {
  liveCatalogProducts = mergeCatalogProducts(liveRows);
  return liveCatalogProducts;
}

export function getCatalogProducts() {
  return liveCatalogProducts.length > 0 ? liveCatalogProducts : PRODUCTS;
}

export function getProductById(productId) {
  const catalog = getCatalogProducts();
  return (
    catalog.find((p) => p.id === productId || p.slug === productId || p.sku === productId) ||
    PRODUCTS.find((p) => p.id === productId || p.slug === productId) ||
    null
  );
}

export function getDefaultVariant(product) {
  if (!product || !Array.isArray(product.variants)) return null;
  return product.variants.find((v) => v.available !== false) || product.variants[0] || null;
}
