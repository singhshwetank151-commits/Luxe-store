-- Add structured AI-separated color options to products and validate color pricing/images in checkout quotes

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS color_options jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_color_options_is_array'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_color_options_is_array
      CHECK (jsonb_typeof(color_options) = 'array');
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.calculate_checkout_quote(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item JSONB;
  v_product RECORD;
  v_variant RECORD;
  v_inventory RECORD;
  v_variant_id UUID := NULL;
  v_variant_sku TEXT := NULL;
  v_unit_price NUMERIC(12, 2);
  v_orig_price NUMERIC(12, 2);
  v_line_subtotal NUMERIC(12, 2);
  v_line_discount NUMERIC(12, 2);
  v_subtotal NUMERIC(12, 2) := 0;
  v_total_discount NUMERIC(12, 2) := 0;
  v_shipping_charge NUMERIC(12, 2) := 0;
  v_final_amount NUMERIC(12, 2) := 0;
  v_line_items JSONB := '[]'::JSONB;
  v_qty INTEGER;
  v_avail_stock INTEGER := 0;
  v_variant_label TEXT;
  v_item_image TEXT;
  v_color_name TEXT;
  v_color_entry JSONB := NULL;
  v_color_price NUMERIC(12, 2);
  v_color_orig NUMERIC(12, 2);
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty.';
  END IF;

  IF jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'Cart cannot contain more than 50 distinct items.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INTEGER;
    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > 50 THEN
      RAISE EXCEPTION 'Invalid product quantity requested (must be 1-50).';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = (v_item->>'product_id')::UUID
      AND status = 'active';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'One or more products in your bag are no longer available.';
    END IF;

    v_avail_stock := 0;
    SELECT * INTO v_inventory
    FROM public.inventory
    WHERE product_id = v_product.id;

    IF FOUND THEN
      v_avail_stock := COALESCE(v_inventory.available_quantity, 0);
    END IF;

    IF v_product.scheduled_discount_price IS NOT NULL
       AND (v_product.scheduled_discount_start IS NULL OR NOW() >= v_product.scheduled_discount_start)
       AND (v_product.scheduled_discount_end IS NULL OR NOW() <= v_product.scheduled_discount_end)
    THEN
      v_unit_price := v_product.scheduled_discount_price;
    ELSE
      v_unit_price := v_product.selling_price;
    END IF;

    v_orig_price := COALESCE(v_product.original_price, v_unit_price);
    v_item_image := v_product.main_image_url;
    v_variant_id := NULL;
    v_variant_sku := NULL;
    v_variant_label := NULL;
    v_color_entry := NULL;
    v_color_name := NULLIF(
      LEFT(REGEXP_REPLACE(TRIM(COALESCE(v_item->>'color_name', '')), '[[:cntrl:]<>]', '', 'g'), 64),
      ''
    );

    IF v_color_name IS NOT NULL
       AND v_product.color_options IS NOT NULL
       AND jsonb_typeof(v_product.color_options) = 'array'
       AND jsonb_array_length(v_product.color_options) > 0
    THEN
      SELECT c INTO v_color_entry
      FROM jsonb_array_elements(v_product.color_options) AS c
      WHERE LOWER(TRIM(COALESCE(c->>'name', ''))) = LOWER(v_color_name)
      LIMIT 1;

      IF v_color_entry IS NULL THEN
        RAISE EXCEPTION 'Selected color "%" for % is unavailable.', v_color_name, v_product.name;
      END IF;

      IF NULLIF(TRIM(COALESCE(v_color_entry->>'price', '')), '') ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_color_price := (v_color_entry->>'price')::NUMERIC(12, 2);
        IF v_color_price > 0 THEN
          v_unit_price := v_color_price;
        END IF;
      END IF;

      IF NULLIF(TRIM(COALESCE(v_color_entry->>'original_price', '')), '') ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_color_orig := (v_color_entry->>'original_price')::NUMERIC(12, 2);
        IF v_color_orig > 0 THEN
          v_orig_price := v_color_orig;
        END IF;
      END IF;

      IF NULLIF(TRIM(COALESCE(v_color_entry->>'image_url', '')), '') IS NOT NULL THEN
        v_item_image := TRIM(v_color_entry->>'image_url');
      END IF;
    END IF;

    v_orig_price := GREATEST(v_unit_price, COALESCE(v_orig_price, v_unit_price));

    IF v_item ? 'variant_id' AND NULLIF(v_item->>'variant_id', '') IS NOT NULL THEN
      SELECT * INTO v_variant
      FROM public.product_variants
      WHERE id = (v_item->>'variant_id')::UUID
        AND product_id = v_product.id
        AND is_active = TRUE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected variant for % is unavailable.', v_product.name;
      END IF;

      v_variant_id := v_variant.id;
      v_variant_sku := v_variant.variant_sku;
      v_unit_price := GREATEST(0, v_unit_price + COALESCE(v_variant.price_adjustment, 0));
      v_orig_price := GREATEST(v_unit_price, v_orig_price + COALESCE(v_variant.price_adjustment, 0));
      v_avail_stock := LEAST(v_avail_stock, COALESCE(v_variant.available_stock, 0));
      v_variant_label := CONCAT_WS(' / ', v_variant.size, v_variant.color, v_variant.model, v_variant.option_value);
    ELSIF v_item ? 'variant_label' AND NULLIF(TRIM(v_item->>'variant_label'), '') IS NOT NULL THEN
      v_variant_label := LEFT(REGEXP_REPLACE(TRIM(v_item->>'variant_label'), '[[:cntrl:]<>]', '', 'g'), 64);
    ELSIF v_color_name IS NOT NULL THEN
      v_variant_label := v_color_name;
    END IF;

    IF v_avail_stock < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for % (available: %).', v_product.name, v_avail_stock;
    END IF;

    v_line_subtotal := ROUND(v_unit_price * v_qty, 2);
    v_line_discount := ROUND(GREATEST(0, v_orig_price - v_unit_price) * v_qty, 2);

    v_subtotal := v_subtotal + v_line_subtotal;
    v_total_discount := v_total_discount + v_line_discount;

    v_line_items := v_line_items || jsonb_build_object(
      'product_id', v_product.id,
      'variant_id', v_variant_id,
      'product_name', v_product.name,
      'sku', COALESCE(v_variant_sku, v_product.sku),
      'variant_label', v_variant_label,
      'image_url', v_item_image,
      'quantity', v_qty,
      'unit_price', v_unit_price,
      'original_price', v_orig_price,
      'line_total', v_line_subtotal
    );
  END LOOP;

  v_shipping_charge := 0;
  v_final_amount := ROUND(v_subtotal, 2);

  RETURN jsonb_build_object(
    'subtotal_amount', ROUND(v_subtotal, 2),
    'discount_amount', ROUND(v_total_discount, 2),
    'shipping_amount', 0,
    'final_amount', v_final_amount,
    'free_shipping_threshold', 0,
    'items', v_line_items
  );
END;
$function$;
