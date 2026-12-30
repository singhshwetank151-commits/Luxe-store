import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDefaultVariant, getProductById } from '../data/catalog';
import { syncShopperCartToServer, trackProductEvent } from '../lib/analytics';
import { CartContext, useAuth, useCatalog } from './storeHooks';
import {
  calculateAuthoritativeCartTotals,
  MAX_CART_DISTINCT_ITEMS,
  MAX_ITEM_QUANTITY,
  safeJsonParse,
  sanitizeCartItems,
} from '../lib/security';

const BASE_STORAGE_KEY = 'luxe_store_cart_v1';

function loadStoredCart(storageKey) {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = safeJsonParse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          typeof entry.productId === 'string' &&
          entry.productId.trim() &&
          Number.isInteger(Number(entry.quantity)) &&
          Number(entry.quantity) >= 1
      )
      .slice(0, MAX_CART_DISTINCT_ITEMS);
  } catch {
    return [];
  }
}

function ScopedCartProvider({ storageKey, children }) {
  const { loading: catalogLoading, products: catalogProducts } = useCatalog();
  const [items, setItems] = useState(() => loadStoredCart(storageKey));
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [drawerView, setDrawerView] = useState('cart');
  const hasMutatedCartRef = useRef(false);

  useEffect(() => {
    if (catalogLoading) return;
    setItems((prev) => sanitizeCartItems(prev));
  }, [catalogLoading, catalogProducts]);

  useEffect(() => {
    if (catalogLoading) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }, [storageKey, items, catalogLoading]);

  const addToCart = useCallback((productId, variantId) => {
    try {
      const product = getProductById(productId);
      if (!product) {
        return { ok: false, error: 'Product not found in catalog.' };
      }

      const variant =
        (variantId && product.variants?.find((v) => v.id === variantId && v.available !== false)) ||
        getDefaultVariant(product);

      if (!variant || variant.available === false) {
        return { ok: false, error: 'No available variant for this product.' };
      }

      let limitError = '';
      setItems((prev) => {
        const idx = prev.findIndex(
          (entry) => entry.productId === product.id && entry.variantId === variant.id
        );
        if (idx >= 0) {
          if (prev[idx].quantity >= MAX_ITEM_QUANTITY) {
            limitError = `Maximum ${MAX_ITEM_QUANTITY} units allowed per item.`;
            return prev;
          }
          const next = [...prev];
          next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
          return next;
        }
        if (prev.length >= MAX_CART_DISTINCT_ITEMS) {
          limitError = `Basket limit of ${MAX_CART_DISTINCT_ITEMS} distinct items reached.`;
          return prev;
        }
        const unitPrice = Number.isFinite(Number(variant.price)) && Number(variant.price) > 0
          ? Number(variant.price)
          : product.price;
        const formattedPrice = variant.formattedPrice || product.formattedPrice;
        const unitImage = variant.image || product.image;

        return [
          ...prev,
          {
            productId: product.id,
            variantId: variant.id,
            variantLabel: variant.label,
            colorName: variant.colorName || null,
            colorHex: variant.colorHex || null,
            title: product.title,
            price: unitPrice,
            formattedPrice,
            image: unitImage,
            quantity: 1,
          },
        ];
      });

      if (limitError) {
        return { ok: false, error: limitError };
      }

      hasMutatedCartRef.current = true;
      trackProductEvent(product, 'add_to_cart');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to add item to cart.' };
    }
  }, []);

  const updateQuantity = useCallback((productId, variantId, delta) => {
    if (!Number.isInteger(delta) || delta === 0) return;
    hasMutatedCartRef.current = true;

    setItems((prev) =>
      prev
        .map((entry) => {
          if (entry.productId !== productId || entry.variantId !== variantId) return entry;
          const nextQty = Math.min(MAX_ITEM_QUANTITY, entry.quantity + delta);
          return { ...entry, quantity: nextQty };
        })
        .filter((entry) => Number.isInteger(entry.quantity) && entry.quantity > 0)
    );
  }, []);

  const removeFromCart = useCallback((productId, variantId) => {
    hasMutatedCartRef.current = true;
    setItems((prev) =>
      prev.filter((entry) => !(entry.productId === productId && entry.variantId === variantId))
    );
  }, []);

  const updateVariant = useCallback((productId, oldVariantId, newVariantId) => {
    if (!productId || !newVariantId || oldVariantId === newVariantId) return;
    const product = getProductById(productId);
    const nextVariant = product?.variants?.find(
      (v) => v.id === newVariantId && v.available !== false
    );
    if (!product || !nextVariant) return;

    hasMutatedCartRef.current = true;
    setItems((prev) => {
      const targetIdx = prev.findIndex(
        (entry) => entry.productId === product.id && entry.variantId === oldVariantId
      );
      if (targetIdx === -1) return prev;
      const existingNewIdx = prev.findIndex(
        (entry) => entry.productId === product.id && entry.variantId === nextVariant.id
      );

      if (existingNewIdx >= 0 && existingNewIdx !== targetIdx) {
        const mergedQty = Math.min(
          MAX_ITEM_QUANTITY,
          prev[existingNewIdx].quantity + prev[targetIdx].quantity
        );
        return prev
          .map((entry, idx) =>
            idx === existingNewIdx ? { ...entry, quantity: mergedQty } : entry
          )
          .filter((_, idx) => idx !== targetIdx);
      }

      const nextUnitPrice =
        Number.isFinite(Number(nextVariant.price)) && Number(nextVariant.price) > 0
          ? Number(nextVariant.price)
          : product.price;
      const nextFormattedPrice = nextVariant.formattedPrice || product.formattedPrice;
      const nextImage = nextVariant.image || product.image;

      return prev.map((entry, idx) =>
        idx === targetIdx
          ? {
              ...entry,
              variantId: nextVariant.id,
              variantLabel: nextVariant.label,
              colorName: nextVariant.colorName || null,
              colorHex: nextVariant.colorHex || null,
              price: nextUnitPrice,
              formattedPrice: nextFormattedPrice,
              image: nextImage,
            }
          : entry
      );
    });
  }, []);

  const clearCart = useCallback(() => {
    hasMutatedCartRef.current = true;
    setItems([]);
  }, []);

  const authoritativeTotals = useMemo(() => {
    if (items.length === 0) {
      return { subtotal: 0, itemCount: 0, items: [] };
    }
    if (catalogLoading) {
      return {
        subtotal: items.reduce((sum, item) => sum + (Number(item.price) || 0) * item.quantity, 0),
        itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
        items,
      };
    }
    const quote = calculateAuthoritativeCartTotals(items);
    if (!quote.ok) {
      const clean = sanitizeCartItems(items);
      return {
        subtotal: clean.reduce((sum, item) => sum + item.price * item.quantity, 0),
        itemCount: clean.reduce((sum, item) => sum + item.quantity, 0),
        items: clean,
      };
    }
    return {
      subtotal: quote.subtotal,
      itemCount: quote.itemCount,
      items: quote.items,
    };
  }, [items, catalogLoading]);

  const cartCount = authoritativeTotals.itemCount;
  const subtotal = authoritativeTotals.subtotal;

  useEffect(() => {
    if (catalogLoading) return undefined;
    if (authoritativeTotals.items.length === 0 && !hasMutatedCartRef.current) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      syncShopperCartToServer(authoritativeTotals.items);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [authoritativeTotals.items, catalogLoading]);

  const openCart = useCallback(() => {
    setDrawerView('cart');
    setIsCartOpen(true);
  }, []);

  const openCheckout = useCallback(() => {
    setDrawerView('checkout');
    setIsCartOpen(true);
  }, []);

  const closeCart = useCallback(() => {
    setIsCartOpen(false);
    setDrawerView('cart');
  }, []);

  const value = useMemo(
    () => ({
      items: authoritativeTotals.items,
      cartCount,
      subtotal,
      isCartOpen,
      drawerView,
      setDrawerView,
      openCart,
      openCheckout,
      closeCart,
      addToCart,
      updateQuantity,
      updateVariant,
      removeFromCart,
      clearCart,
    }),
    [
      authoritativeTotals.items,
      cartCount,
      subtotal,
      isCartOpen,
      drawerView,
      openCart,
      openCheckout,
      closeCart,
      addToCart,
      updateQuantity,
      updateVariant,
      removeFromCart,
      clearCart,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function CartProvider({ children }) {
  const { user } = useAuth();
  const storageKey = `${BASE_STORAGE_KEY}:${user?.id || 'guest'}`;

  // Keying by user?.id isolates carts immediately across account switches & sign-outs
  return (
    <ScopedCartProvider key={storageKey} storageKey={storageKey}>
      {children}
    </ScopedCartProvider>
  );
}
