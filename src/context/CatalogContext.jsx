import { useCallback, useEffect, useMemo, useState } from 'react';
import { PRODUCTS, setLiveCatalogProducts } from '../data/catalog';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { withNetworkGuard } from '../lib/security';
import { CatalogContext } from './storeHooks';

const CATALOG_PAGE_SIZE = 200;
const CATALOG_MAX_ROWS = 2000;
const CATALOG_SELECT =
  'id, name, slug, sku, category_id, brand, short_description, full_description, selling_price, original_price, main_image_url, video_url, color_options, status, created_at, categories(id, name, slug, variant_label, variant_options), inventory(available_quantity, low_stock_threshold, stock_status), product_images(id, image_url, alt_text, display_order, is_primary), product_specifications(spec_key, spec_value, display_order)';

export function CatalogProvider({ children }) {
  const [products, setProducts] = useState(PRODUCTS);
  const [hasLiveProducts, setHasLiveProducts] = useState(false);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  const refreshCatalog = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) {
      setProducts(PRODUCTS);
      setHasLiveProducts(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const allRows = [];
      let fetchError = null;

      for (let from = 0; from < CATALOG_MAX_ROWS; from += CATALOG_PAGE_SIZE) {
        const to = from + CATALOG_PAGE_SIZE - 1;
        const { data, error } = await withNetworkGuard(
          supabase
            .from('products')
            .select(CATALOG_SELECT)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .range(from, to),
          12000
        );

        if (error) {
          fetchError = error;
          break;
        }
        if (!Array.isArray(data) || data.length === 0) {
          break;
        }
        allRows.push(...data);
        if (data.length < CATALOG_PAGE_SIZE) {
          break;
        }
      }

      if (!fetchError && allRows.length > 0) {
        const merged = setLiveCatalogProducts(allRows);
        setProducts(merged);
        setHasLiveProducts(true);
      } else if (!fetchError) {
        setLiveCatalogProducts([]);
        setProducts(PRODUCTS);
        setHasLiveProducts(false);
      }
    } catch {
      // Keep current catalog if offline or unreachable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCatalog();
  }, [refreshCatalog]);

  const value = useMemo(
    () => ({
      products,
      loading,
      hasLiveProducts,
      refreshCatalog,
    }),
    [products, loading, hasLiveProducts, refreshCatalog]
  );

  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}
