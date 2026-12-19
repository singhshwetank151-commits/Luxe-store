import { csvEscapeCell } from './security.js';

export function getNormalizedInventory(prod) {
  const inv = Array.isArray(prod?.inventory) ? prod.inventory[0] : prod?.inventory;
  const availableQuantity = Math.max(0, Number(inv?.available_quantity ?? 0) || 0);
  const reservedQuantity = Math.max(0, Number(inv?.reserved_quantity ?? 0) || 0);
  const lowStockThreshold = Math.max(0, Number(inv?.low_stock_threshold ?? 3) || 0);
  let stockStatus = inv?.stock_status || 'in_stock';
  if (availableQuantity <= 0) stockStatus = 'out_of_stock';
  else if (availableQuantity <= lowStockThreshold && stockStatus === 'in_stock') {
    stockStatus = 'low_stock';
  }
  return {
    id: inv?.id || null,
    availableQuantity,
    reservedQuantity,
    lowStockThreshold,
    stockStatus,
    updatedAt: inv?.updated_at || null,
  };
}

export function getDiscountPercent(sellingPrice, originalPrice) {
  const sell = Number(sellingPrice) || 0;
  const mrp = Number(originalPrice) || 0;
  if (sell <= 0 || mrp <= sell) return 0;
  return Math.round(((mrp - sell) / mrp) * 100);
}

export function getOrderedPhotoCount(prod) {
  const seen = new Set();
  for (const img of Array.isArray(prod?.product_images) ? prod.product_images : []) {
    const u = String(img?.image_url || '').trim();
    if (u) seen.add(u);
  }
  const main = String(prod?.main_image_url || '').trim();
  if (main) seen.add(main);
  return seen.size;
}

/**
 * Summarizes catalog health, inventory valuation, category breakdown, per-product
 * storefront engagement, and per-product stock movement history.
 */
export function summarizeAdminCatalog(
  products = [],
  productViews = [],
  inventoryTransactions = []
) {
  const list = Array.isArray(products) ? products : [];
  const engagementByProductId = new Map();

  for (const row of Array.isArray(productViews) ? productViews : []) {
    const pid = row?.product_id;
    if (!pid || String(pid).startsWith('page:') || String(pid).startsWith('filter:')) continue;
    let bucket = engagementByProductId.get(pid);
    if (!bucket) {
      bucket = { views: 0, bagAdds: 0, checkouts: 0 };
      engagementByProductId.set(pid, bucket);
    }
    const ev = row.event_type || 'product_view';
    if (ev === 'product_view' || ev === 'lookbook_focus') bucket.views += 1;
    else if (ev === 'add_to_cart') bucket.bagAdds += 1;
    else if (ev === 'checkout_start') bucket.checkouts += 1;
  }

  const transactionsByProductId = new Map();
  for (const tx of Array.isArray(inventoryTransactions) ? inventoryTransactions : []) {
    const pid = tx?.product_id;
    if (!pid) continue;
    const arr = transactionsByProductId.get(pid) || [];
    arr.push(tx);
    transactionsByProductId.set(pid, arr);
  }

  let activeProducts = 0;
  let draftProducts = 0;
  let totalUnitsAvailable = 0;
  let totalUnitsReserved = 0;
  let totalInventoryValue = 0;
  let totalMrpValue = 0;
  let inStockCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let withVideoCount = 0;
  let withMultiPhotoCount = 0;
  let missingMediaCount = 0;
  let totalPhotosCount = 0;

  const categoryMap = new Map();
  const brandSet = new Set();

  for (const prod of list) {
    const inv = getNormalizedInventory(prod);
    const price = Math.max(0, Number(prod?.selling_price) || 0);
    const mrp = Math.max(price, Number(prod?.original_price) || price);
    const photoCount = getOrderedPhotoCount(prod);
    const hasVideo = Boolean(String(prod?.video_url || '').trim());

    if (prod?.status === 'active') activeProducts += 1;
    else draftProducts += 1;

    totalUnitsAvailable += inv.availableQuantity;
    totalUnitsReserved += inv.reservedQuantity;
    totalInventoryValue += inv.availableQuantity * price;
    totalMrpValue += inv.availableQuantity * mrp;

    if (inv.stockStatus === 'out_of_stock' || inv.availableQuantity <= 0) {
      outOfStockCount += 1;
    } else if (inv.stockStatus === 'low_stock' || inv.availableQuantity <= inv.lowStockThreshold) {
      lowStockCount += 1;
    } else {
      inStockCount += 1;
    }

    totalPhotosCount += photoCount;
    if (hasVideo) withVideoCount += 1;
    if (photoCount >= 2) withMultiPhotoCount += 1;
    if (photoCount < 2 || !hasVideo) missingMediaCount += 1;

    const brandName = String(prod?.brand || '').trim();
    if (brandName) brandSet.add(brandName);

    const catName = prod?.categories?.name || 'Uncategorized';
    const catKey = prod?.category_id || catName;
    let catEntry = categoryMap.get(catKey);
    if (!catEntry) {
      catEntry = { id: catKey, name: catName, count: 0, totalUnits: 0, value: 0 };
      categoryMap.set(catKey, catEntry);
    }
    catEntry.count += 1;
    catEntry.totalUnits += inv.availableQuantity;
    catEntry.value += inv.availableQuantity * price;
  }

  return {
    kpis: {
      totalProducts: list.length,
      activeProducts,
      draftProducts,
      totalUnitsAvailable,
      totalUnitsReserved,
      totalInventoryValue,
      totalMrpValue,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      withVideoCount,
      withMultiPhotoCount,
      missingMediaCount,
      avgPhotosPerProduct: list.length > 0 ? Number((totalPhotosCount / list.length).toFixed(1)) : 0,
    },
    categories: Array.from(categoryMap.values()).sort((a, b) => b.count - a.count),
    brands: Array.from(brandSet).sort((a, b) => a.localeCompare(b)),
    engagementByProductId,
    transactionsByProductId,
  };
}

export function buildInventoryCsv(products = [], productViews = []) {
  const { engagementByProductId } = summarizeAdminCatalog(products, productViews, []);
  const headers = [
    'Product Name',
    'SKU',
    'Brand',
    'Category',
    'Status',
    'Selling Price (INR)',
    'MRP (INR)',
    'Discount %',
    'Available Qty',
    'Reserved Qty',
    'Low Threshold',
    'Stock Status',
    'Stock Value (INR)',
    'Total Sold',
    'Photos Count',
    'Has Video',
    'Live Views',
    'Bag Adds',
    'Updated At',
  ];

  const rows = (Array.isArray(products) ? products : []).map((prod) => {
    const inv = getNormalizedInventory(prod);
    const price = Math.max(0, Number(prod?.selling_price) || 0);
    const mrp = prod?.original_price != null ? Number(prod.original_price) : '';
    const discountPct = getDiscountPercent(price, prod?.original_price);
    const eng = engagementByProductId.get(prod?.id) || { views: 0, bagAdds: 0 };
    const photoCount = getOrderedPhotoCount(prod);
    const updatedAt = inv.updatedAt || prod?.updated_at || prod?.created_at || '';

    return [
      prod?.name || '',
      prod?.sku || '',
      prod?.brand || '',
      prod?.categories?.name || '',
      prod?.status || 'active',
      price,
      mrp,
      discountPct > 0 ? `${discountPct}%` : '0%',
      inv.availableQuantity,
      inv.reservedQuantity,
      inv.lowStockThreshold,
      inv.stockStatus,
      inv.availableQuantity * price,
      Number(prod?.total_sold || 0),
      photoCount,
      prod?.video_url ? 'Yes' : 'No',
      eng.views,
      eng.bagAdds,
      updatedAt,
    ]
      .map(csvEscapeCell)
      .join(',');
  });

  return [headers.map(csvEscapeCell).join(','), ...rows].join('\n');
}
