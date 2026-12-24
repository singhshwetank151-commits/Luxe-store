import { formatLocationLabel } from './trackingSummary.js';

export function normalizeCartItemsArray(rawItems = [], productsById = new Map()) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => {
      const productId = String(entry.productId || entry.product_id || '').trim();
      const prod = productId ? productsById.get(productId) : null;
      const qty = Math.max(1, Math.min(50, Number(entry.quantity) || 1));
      const price = Number(entry.price ?? prod?.selling_price ?? 0) || 0;
      return {
        productId,
        title: String(entry.title || prod?.name || 'Product').trim(),
        brand: String(entry.brand || prod?.brand || '').trim(),
        category: String(entry.category || prod?.categories?.name || '').trim(),
        image: String(entry.image || prod?.main_image_url || '').trim(),
        price,
        quantity: qty,
        variantLabel: String(entry.variantLabel || entry.variantId || '').trim(),
      };
    })
    .filter((entry) => entry.productId || entry.title);
}

export function mergeCartRecords(visitorCartRows = [], dbCartRows = [], productsById = new Map()) {
  const byUserId = new Map();
  const byVisitorId = new Map();
  const normalizedList = [];

  for (const row of Array.isArray(visitorCartRows) ? visitorCartRows : []) {
    if (!row) continue;
    const items = normalizeCartItemsArray(row.items, productsById);
    const itemCount =
      Number(row.item_count ?? row.itemCount) ||
      items.reduce((sum, it) => sum + it.quantity, 0);
    const subtotal =
      Number(row.subtotal) ||
      items.reduce((sum, it) => sum + it.price * it.quantity, 0);

    const normalized = {
      visitorId: row.visitor_id || '',
      userId: row.user_id || null,
      items,
      itemCount,
      subtotal,
      city: String(row.visitor_city || '').trim(),
      region: String(row.visitor_region || '').trim(),
      country: String(row.visitor_country || '').trim(),
      updatedAt: row.updated_at || '',
    };

    normalizedList.push(normalized);
    if (normalized.visitorId && normalized.itemCount > 0) {
      byVisitorId.set(normalized.visitorId, normalized);
    }
    if (normalized.userId && normalized.itemCount > 0) {
      const existing = byUserId.get(normalized.userId);
      if (!existing || normalized.updatedAt > existing.updatedAt) {
        byUserId.set(normalized.userId, normalized);
      }
    }
  }

  for (const cartRow of Array.isArray(dbCartRows) ? dbCartRows : []) {
    if (!cartRow?.user_id) continue;
    const relItems = Array.isArray(cartRow.cart_items) ? cartRow.cart_items : [];
    const items = normalizeCartItemsArray(relItems, productsById);
    const itemCount = items.reduce((sum, it) => sum + it.quantity, 0);
    if (itemCount <= 0) continue;

    const subtotal = items.reduce((sum, it) => sum + it.price * it.quantity, 0);
    const existing = byUserId.get(cartRow.user_id);
    const candidate = {
      visitorId: existing?.visitorId || '',
      userId: cartRow.user_id,
      items,
      itemCount,
      subtotal,
      city: existing?.city || '',
      region: existing?.region || '',
      country: existing?.country || '',
      updatedAt: cartRow.updated_at || existing?.updatedAt || '',
    };

    if (!existing || existing.items.length === 0 || candidate.updatedAt > existing.updatedAt) {
      byUserId.set(cartRow.user_id, candidate);
    }
  }

  const guestActiveCarts = normalizedList
    .filter((c) => !c.userId && c.itemCount > 0 && c.items.length > 0)
    .sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1));

  return {
    normalizedCarts: normalizedList,
    guestActiveCarts,
    cartsByUserId: byUserId,
    cartsByVisitorId: byVisitorId,
  };
}

export function buildClientDossiers({
  clients = [],
  addresses = [],
  orders = [],
  views = [],
  cartsByUserId = new Map(),
} = {}) {
  const addressesByUser = new Map();
  for (const addr of Array.isArray(addresses) ? addresses : []) {
    if (!addr?.user_id) continue;
    const list = addressesByUser.get(addr.user_id) || [];
    list.push(addr);
    addressesByUser.set(addr.user_id, list);
  }

  const ordersByUser = new Map();
  for (const ord of Array.isArray(orders) ? orders : []) {
    if (!ord?.user_id) continue;
    const list = ordersByUser.get(ord.user_id) || [];
    list.push(ord);
    ordersByUser.set(ord.user_id, list);
  }

  const viewStatsByUser = new Map();
  for (const v of Array.isArray(views) ? views : []) {
    if (!v?.user_id) continue;
    let bucket = viewStatsByUser.get(v.user_id);
    if (!bucket) {
      bucket = {
        city: '',
        region: '',
        country: '',
        productViews: 0,
        addToBagCount: 0,
        lastSeenAt: '',
        viewedMap: new Map(),
      };
      viewStatsByUser.set(v.user_id, bucket);
    }
    const ev = v.event_type || 'product_view';
    if (ev === 'product_view' || ev === 'lookbook_focus') bucket.productViews += 1;
    if (ev === 'add_to_cart') bucket.addToBagCount += 1;
    if (v.viewed_at && (!bucket.lastSeenAt || v.viewed_at > bucket.lastSeenAt)) {
      bucket.lastSeenAt = v.viewed_at;
    }
    if (v.visitor_city && !bucket.city) {
      bucket.city = v.visitor_city;
      bucket.region = v.visitor_region || '';
      bucket.country = v.visitor_country || '';
    }
    if (
      (ev === 'product_view' || ev === 'lookbook_focus' || ev === 'add_to_cart') &&
      v.product_id &&
      !String(v.product_id).startsWith('page:') &&
      !String(v.product_id).startsWith('filter:')
    ) {
      const prev = bucket.viewedMap.get(v.product_id);
      if (!prev) {
        bucket.viewedMap.set(v.product_id, {
          productId: v.product_id,
          title: v.product_title || 'Item',
          price: v.product_price,
          views: 1,
          lastViewedAt: v.viewed_at || '',
        });
      } else {
        prev.views += 1;
        if (v.viewed_at && v.viewed_at > prev.lastViewedAt) {
          prev.lastViewedAt = v.viewed_at;
        }
      }
    }
  }

  let clientsWithCartCount = 0;
  let totalClientBagValue = 0;
  let clientsWithOrdersCount = 0;

  const dossiers = (Array.isArray(clients) ? clients : []).map((client) => {
    const userAddrs = [...(addressesByUser.get(client.id) || [])].sort(
      (a, b) => Number(Boolean(b.is_default)) - Number(Boolean(a.is_default))
    );
    const defaultAddr = userAddrs[0] || null;
    const userOrders = ordersByUser.get(client.id) || [];
    const viewBucket = viewStatsByUser.get(client.id) || null;
    const activeCart = cartsByUserId.get(client.id) || null;

    const city = defaultAddr?.city || activeCart?.city || viewBucket?.city || '';
    const region = defaultAddr?.state || activeCart?.region || viewBucket?.region || '';
    const country = defaultAddr?.country || activeCart?.country || viewBucket?.country || '';
    const locationLabel = formatLocationLabel(city, region, country);

    const validOrders = userOrders.filter(
      (o) => o.delivery_status !== 'cancelled' && o.delivery_status !== 'refunded'
    );
    const totalSpent = validOrders.reduce((sum, o) => sum + (Number(o.final_amount) || 0), 0);

    if (activeCart && activeCart.itemCount > 0) {
      clientsWithCartCount += 1;
      totalClientBagValue += Number(activeCart.subtotal) || 0;
    }
    if (userOrders.length > 0) {
      clientsWithOrdersCount += 1;
    }

    const recentViewed = viewBucket
      ? Array.from(viewBucket.viewedMap.values())
          .sort((a, b) => (b.lastViewedAt > a.lastViewedAt ? 1 : -1))
          .slice(0, 6)
      : [];

    return {
      ...client,
      addresses: userAddrs,
      city,
      region,
      country,
      locationLabel,
      phone: client.phone || defaultAddr?.phone || '',
      activeCart,
      orders: userOrders,
      ordersCount: userOrders.length,
      totalSpent,
      productViewsCount: viewBucket?.productViews || 0,
      addToBagEventsCount: viewBucket?.addToBagCount || 0,
      lastSeenAt: viewBucket?.lastSeenAt || activeCart?.updatedAt || client.created_at || '',
      recentViewed,
    };
  });

  dossiers.sort((a, b) => {
    const bagA = a.activeCart?.itemCount || 0;
    const bagB = b.activeCart?.itemCount || 0;
    if ((bagA > 0) !== (bagB > 0)) return bagB > 0 ? 1 : -1;
    if (b.ordersCount !== a.ordersCount) return b.ordersCount - a.ordersCount;
    return (b.lastSeenAt || '') > (a.lastSeenAt || '') ? 1 : -1;
  });

  return {
    dossiers,
    stats: {
      totalClients: dossiers.length,
      clientsWithCartCount,
      totalClientBagValue,
      clientsWithOrdersCount,
    },
  };
}
