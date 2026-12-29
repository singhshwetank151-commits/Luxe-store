import { withBase } from '../lib/basePath.js';
import { formatInr } from '../lib/currency.js';
import { matchesProductSearch } from '../lib/search.js';

export const STORE_WARRANTY_COPY = '2-year mechanical warranty';
export const FALLBACK_WATCH_IMAGE = withBase('/products/watch-silver-skeleton.png');
export const SHOE_SIZE_OPTIONS = ['40/6', '41/7', '42/8', '43/9', '44/10'];
export const CLOTHING_SIZE_OPTIONS = ['S', 'M', 'L', 'XL', 'XXL'];

export function isShoeProduct(productOrRow) {
  if (!productOrRow || typeof productOrRow !== 'object') return false;
  const slug = String(
    productOrRow.categorySlug || productOrRow.categories?.slug || ''
  )
    .trim()
    .toLowerCase();
  const name = String(
    productOrRow.category || productOrRow.categories?.name || ''
  )
    .trim()
    .toLowerCase();
  return slug === 'shoes' || name === 'shoes';
}

export function isClothingProduct(productOrRow) {
  if (!productOrRow || typeof productOrRow !== 'object') return false;
  const slug = String(
    productOrRow.categorySlug || productOrRow.categories?.slug || ''
  )
    .trim()
    .toLowerCase();
  const name = String(
    productOrRow.category || productOrRow.categories?.name || ''
  )
    .trim()
    .toLowerCase();
  return slug === 'clothing' || name === 'clothing';
}

export function resolveCategoryVariantConfig(productOrRow) {
  const cat = productOrRow?.categories || null;
  const hasDbOptionsField = cat && Array.isArray(cat.variant_options);
  const rawDbOptions = hasDbOptionsField
    ? cat.variant_options.map((v) => String(v || '').trim()).filter(Boolean)
    : null;
  const dbLabel = String(cat?.variant_label || '').trim();

  if (rawDbOptions && rawDbOptions.length > 0) {
    return {
      variantLabel: dbLabel || 'Select Size',
      options: rawDbOptions,
    };
  }

  // Only fall back when DB column was not supplied (e.g. legacy fixtures); empty [] explicitly disables options
  if (!hasDbOptionsField) {
    if (isShoeProduct(productOrRow)) {
      return {
        variantLabel: dbLabel || 'Select Size (EU / UK)',
        options: SHOE_SIZE_OPTIONS,
      };
    }
    if (isClothingProduct(productOrRow)) {
      return {
        variantLabel: dbLabel || 'Select Size',
        options: CLOTHING_SIZE_OPTIONS,
      };
    }
  }

  return {
    variantLabel: '',
    options: [],
  };
}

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
  if (!Number.isFinite(price) || price <= 0) {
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

export const PRODUCTS = [];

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
        'Collection'
    ) || 'Collection';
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
  const rawVideoUrl = String(row.video_url || '').trim();
  const videoUrl =
    rawVideoUrl &&
    ((rawVideoUrl.startsWith('/') && !rawVideoUrl.startsWith('//')) ||
      /^https:\/\/[^\s<>]+$/i.test(rawVideoUrl))
      ? rawVideoUrl
      : null;
  const cleanTitle = normalizeCatalogCopy(row.name || 'Untitled Product');
  const cleanBrand = normalizeCatalogCopy(row.brand || 'Luxe Store');
  const shoeItem = isShoeProduct({
    category: categoryName,
    categorySlug: row.categories?.slug || '',
  });
  const clothingItem = isClothingProduct({
    category: categoryName,
    categorySlug: row.categories?.slug || '',
  });
  const { variantLabel, options: categoryOptions } = resolveCategoryVariantConfig({
    category: categoryName,
    categorySlug: row.categories?.slug || '',
    categories: row.categories,
  });
  const prefixSize = /size/i.test(variantLabel);
  const variants =
    categoryOptions.length > 0
      ? categoryOptions.map((opt) => {
          const cleanOpt = String(opt).trim();
          const optSlug = slugifyCategory(cleanOpt) || 'opt';
          const formattedLabel =
            prefixSize && !/^size\b/i.test(cleanOpt) ? `Size ${cleanOpt}` : cleanOpt;
          return {
            id: `${sku}::opt-${optSlug}`,
            label: formattedLabel,
            optionValue: cleanOpt,
            size: cleanOpt,
            available: isAvailable,
          };
        })
      : [
          {
            id: sku,
            label: buildCleanEditionLabel(row.short_description, 'Standard Edition'),
            available: isAvailable,
          },
        ];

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
    categorySlug: String(row.categories?.slug || '').trim() || slugifyCategory(categoryName),
    isShoe: shoeItem,
    isClothing: clothingItem,
    variantLabel: variantLabel || 'Edition / Details',
    price,
    originalPrice,
    formattedPrice: formatInr(price),
    formattedOriginalPrice:
      originalPrice && originalPrice > price ? formatInr(originalPrice) : null,
    image: primaryImage,
    images,
    videoUrl,
    description: normalizeCatalogCopy(
      row.full_description ||
        row.short_description ||
        'Curated luxury item from the Luxe Store collection.'
    ),
    shortDescription: normalizeCatalogCopy(row.short_description || ''),
    specs:
      specs.length > 0
        ? specs
        : ['Luxe Store Curated', 'Quality Inspected', 'Free Shipping'],
    variants,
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

  return mappedLive;
}

export function setLiveCatalogProducts(liveRows = []) {
  liveCatalogProducts = mergeCatalogProducts(liveRows);
  return liveCatalogProducts;
}

export function getCatalogProducts() {
  return liveCatalogProducts;
}

export function getProductById(productId) {
  const catalog = getCatalogProducts();
  return (
    catalog.find((p) => p.id === productId || p.slug === productId || p.sku === productId) ||
    null
  );
}

export function getDefaultVariant(product) {
  if (!product || !Array.isArray(product.variants)) return null;
  return product.variants.find((v) => v.available !== false) || product.variants[0] || null;
}

export function slugifyCategory(value) {
  return (
    String(value || '')
      .trim()
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'all'
  );
}

export function extractCategorySummaries(products = []) {
  const map = new Map();

  for (const p of Array.isArray(products) ? products : []) {
    const name = String(p?.category || '').trim();
    if (!name) continue;
    const slug = String(p?.categorySlug || '').trim() || slugifyCategory(name);
    let bucket = map.get(name);
    if (!bucket) {
      bucket = {
        name,
        slug,
        count: 0,
        coverImage: p?.image || FALLBACK_WATCH_IMAGE,
        minPrice: Number.isFinite(Number(p?.price)) && Number(p.price) > 0 ? Number(p.price) : null,
        brands: new Set(),
      };
      map.set(name, bucket);
    }
    bucket.count += 1;
    if (p?.image && (!bucket.coverImage || bucket.coverImage === FALLBACK_WATCH_IMAGE)) {
      bucket.coverImage = p.image;
    }
    const price = Number(p?.price);
    if (Number.isFinite(price) && price > 0 && (bucket.minPrice === null || price < bucket.minPrice)) {
      bucket.minPrice = price;
    }
    const brand = String(p?.brand || '').trim();
    if (brand) bucket.brands.add(brand);
  }

  return Array.from(map.values())
    .map((entry) => ({
      name: entry.name,
      slug: entry.slug,
      count: entry.count,
      coverImage: entry.coverImage,
      minPrice: entry.minPrice,
      formattedMinPrice: entry.minPrice !== null ? formatInr(entry.minPrice) : null,
      brandsPreview: Array.from(entry.brands).slice(0, 3),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function resolveCategoryNameBySlug(products = [], rawSlug = '') {
  const target = slugifyCategory(rawSlug);
  if (!rawSlug || target === 'all') return 'All';
  for (const p of Array.isArray(products) ? products : []) {
    const name = String(p?.category || '').trim();
    if (!name) continue;
    const slug = String(p?.categorySlug || '').trim() || slugifyCategory(name);
    if (slugifyCategory(slug) === target || slugifyCategory(name) === target) {
      return name;
    }
  }
  return 'All';
}

export function extractCategoryOptions(products = []) {
  return [
    'All',
    ...Array.from(
      new Set(
        (Array.isArray(products) ? products : [])
          .map((p) => String(p?.category || '').trim())
          .filter(Boolean)
      )
    ),
  ];
}

export function extractBrandOptions(products = [], selectedCategory = 'All') {
  const scoped =
    !selectedCategory || selectedCategory === 'All'
      ? products
      : (Array.isArray(products) ? products : []).filter(
          (p) => String(p?.category || '').trim() === selectedCategory
        );

  const uniqueBrands = Array.from(
    new Set(
      (Array.isArray(scoped) ? scoped : [])
        .map((p) => String(p?.brand || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  return ['All', ...uniqueBrands];
}

export function filterCatalogProducts(
  products = [],
  { category = 'All', brand = 'All', query = '' } = {}
) {
  return (Array.isArray(products) ? products : []).filter((p) => {
    if (category && category !== 'All' && String(p?.category || '').trim() !== category) {
      return false;
    }
    if (brand && brand !== 'All' && String(p?.brand || '').trim() !== brand) {
      return false;
    }
    if (query && !matchesProductSearch(p, query)) {
      return false;
    }
    return true;
  });
}
