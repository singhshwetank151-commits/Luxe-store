-- Add city/region/country columns to product_views and live shopper cart sync tables/policies

ALTER TABLE public.product_views
  ADD COLUMN IF NOT EXISTS visitor_city text,
  ADD COLUMN IF NOT EXISTS visitor_region text,
  ADD COLUMN IF NOT EXISTS visitor_country text;

CREATE INDEX IF NOT EXISTS idx_product_views_city ON public.product_views (visitor_city)
  WHERE visitor_city IS NOT NULL;

-- Visitor carts snapshot table (tracks both guest and signed-in live bags for Admin visibility)
CREATE TABLE IF NOT EXISTS public.visitor_carts (
  visitor_id text PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  item_count integer NOT NULL DEFAULT 0,
  subtotal numeric(12, 2) NOT NULL DEFAULT 0,
  visitor_city text,
  visitor_region text,
  visitor_country text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_visitor_carts_user_id ON public.visitor_carts (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_visitor_carts_updated_at ON public.visitor_carts (updated_at DESC);

ALTER TABLE public.visitor_carts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS visitor_carts_admin_select ON public.visitor_carts;
CREATE POLICY visitor_carts_admin_select
  ON public.visitor_carts
  FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()));

DROP POLICY IF EXISTS carts_admin_select ON public.carts;
CREATE POLICY carts_admin_select
  ON public.carts
  FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()));

DROP POLICY IF EXISTS cart_items_admin_select ON public.cart_items;
CREATE POLICY cart_items_admin_select
  ON public.cart_items
  FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()));

DROP FUNCTION IF EXISTS public.record_product_view(
  text, text, text, text, numeric, text, text, text, text, text, text, text, text, text, text, text, text, text, text, jsonb
);

CREATE OR REPLACE FUNCTION public.record_product_view(
  p_visitor_id text,
  p_product_id text,
  p_product_slug text DEFAULT NULL::text,
  p_product_title text DEFAULT 'Untitled Item'::text,
  p_product_price numeric DEFAULT NULL::numeric,
  p_event_type text DEFAULT 'product_view'::text,
  p_device_type text DEFAULT 'desktop'::text,
  p_referrer_host text DEFAULT NULL::text,
  p_page_path text DEFAULT NULL::text,
  p_session_id text DEFAULT NULL::text,
  p_os_name text DEFAULT NULL::text,
  p_browser_name text DEFAULT NULL::text,
  p_screen_size text DEFAULT NULL::text,
  p_timezone_name text DEFAULT NULL::text,
  p_language_code text DEFAULT NULL::text,
  p_utm_source text DEFAULT NULL::text,
  p_utm_medium text DEFAULT NULL::text,
  p_utm_campaign text DEFAULT NULL::text,
  p_entry_referrer text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_city text DEFAULT NULL::text,
  p_region text DEFAULT NULL::text,
  p_country text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_visitor text := left(trim(coalesce(p_visitor_id, '')), 64);
  v_product_id text := left(trim(coalesce(p_product_id, '')), 120);
  v_event text := coalesce(nullif(trim(p_event_type), ''), 'product_view');
  v_session text := nullif(left(trim(coalesce(p_session_id, '')), 64), '');
  v_name text := NULL;
  v_email text := NULL;
  v_city text := nullif(left(trim(coalesce(p_city, '')), 80), '');
  v_region text := nullif(left(trim(coalesce(p_region, '')), 80), '');
  v_country text := nullif(left(trim(coalesce(p_country, '')), 80), '');
  v_existing_id uuid := NULL;
  v_new_id uuid;
  v_safe_meta jsonb := CASE WHEN p_metadata IS NOT NULL AND jsonb_typeof(p_metadata) = 'object' THEN p_metadata ELSE '{}'::jsonb END;
BEGIN
  IF length(v_visitor) < 6 OR length(v_product_id) < 1 THEN
    RETURN NULL;
  END IF;

  IF v_event NOT IN (
    'product_view',
    'lookbook_focus',
    'add_to_cart',
    'checkout_start',
    'page_view',
    'filter_change',
    'media_interact',
    'support_click',
    'order_submitted'
  ) THEN
    v_event := 'product_view';
  END IF;

  IF v_uid IS NOT NULL AND public.is_admin(v_uid) THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_existing_id
  FROM public.product_views
  WHERE visitor_id = v_visitor
    AND product_id = v_product_id
    AND event_type = v_event
    AND viewed_at > now() - interval '3 seconds'
  ORDER BY viewed_at DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT p.full_name, coalesce(p.email, u.email)
    INTO v_name, v_email
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE u.id = v_uid;

    IF v_city IS NULL THEN
      SELECT nullif(trim(a.city), ''), nullif(trim(a.state), ''), nullif(trim(a.country), '')
      INTO v_city, v_region, v_country
      FROM public.addresses a
      WHERE a.user_id = v_uid
      ORDER BY a.is_default DESC, a.updated_at DESC
      LIMIT 1;
    END IF;
  END IF;

  INSERT INTO public.product_views (
    visitor_id,
    session_id,
    user_id,
    viewer_name,
    viewer_email,
    product_id,
    product_slug,
    product_title,
    product_price,
    event_type,
    device_type,
    os_name,
    browser_name,
    screen_size,
    timezone_name,
    language_code,
    utm_source,
    utm_medium,
    utm_campaign,
    referrer_host,
    entry_referrer,
    page_path,
    metadata,
    visitor_city,
    visitor_region,
    visitor_country
  )
  VALUES (
    v_visitor,
    v_session,
    v_uid,
    left(v_name, 120),
    left(v_email, 160),
    v_product_id,
    left(trim(coalesce(p_product_slug, '')), 120),
    left(coalesce(nullif(trim(p_product_title), ''), 'Untitled Item'), 140),
    CASE WHEN p_product_price IS NOT NULL AND p_product_price >= 0 THEN p_product_price ELSE NULL END,
    v_event,
    CASE WHEN p_device_type IN ('mobile', 'tablet', 'desktop') THEN p_device_type ELSE 'desktop' END,
    nullif(left(trim(coalesce(p_os_name, '')), 40), ''),
    nullif(left(trim(coalesce(p_browser_name, '')), 48), ''),
    nullif(left(trim(coalesce(p_screen_size, '')), 24), ''),
    nullif(left(trim(coalesce(p_timezone_name, '')), 64), ''),
    nullif(left(trim(coalesce(p_language_code, '')), 24), ''),
    nullif(left(trim(coalesce(p_utm_source, '')), 80), ''),
    nullif(left(trim(coalesce(p_utm_medium, '')), 80), ''),
    nullif(left(trim(coalesce(p_utm_campaign, '')), 120), ''),
    left(trim(coalesce(p_referrer_host, '')), 120),
    nullif(left(trim(coalesce(p_entry_referrer, '')), 120), ''),
    left(trim(coalesce(p_page_path, '')), 200),
    v_safe_meta,
    v_city,
    v_region,
    v_country
  )
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_shopper_cart(
  p_visitor_id text,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_city text DEFAULT NULL::text,
  p_region text DEFAULT NULL::text,
  p_country text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_visitor text := left(trim(coalesce(p_visitor_id, '')), 64);
  v_city text := nullif(left(trim(coalesce(p_city, '')), 80), '');
  v_region text := nullif(left(trim(coalesce(p_region, '')), 80), '');
  v_country text := nullif(left(trim(coalesce(p_country, '')), 80), '');
  v_sanitized jsonb := '[]'::jsonb;
  v_item jsonb;
  v_qty integer;
  v_price numeric;
  v_total_qty integer := 0;
  v_subtotal numeric(12, 2) := 0;
  v_prod_id_text text;
  v_prod_uuid uuid;
  v_prod_row record;
  v_cart_id uuid;
BEGIN
  IF length(v_visitor) < 6 THEN
    RETURN;
  END IF;

  IF v_uid IS NOT NULL AND public.is_admin(v_uid) THEN
    RETURN;
  END IF;

  IF v_uid IS NOT NULL AND v_city IS NULL THEN
    SELECT nullif(trim(a.city), ''), nullif(trim(a.state), ''), nullif(trim(a.country), '')
    INTO v_city, v_region, v_country
    FROM public.addresses a
    WHERE a.user_id = v_uid
    ORDER BY a.is_default DESC, a.updated_at DESC
    LIMIT 1;
  END IF;

  IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LIMIT 25 LOOP
      v_qty := COALESCE(NULLIF(v_item->>'quantity', '')::integer, 0);
      IF v_qty < 1 OR v_qty > 50 THEN
        CONTINUE;
      END IF;

      v_prod_id_text := left(trim(coalesce(v_item->>'productId', '')), 64);
      IF v_prod_id_text = '' THEN
        CONTINUE;
      END IF;

      v_prod_row := NULL;
      IF v_prod_id_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        v_prod_uuid := v_prod_id_text::uuid;
        SELECT p.id, p.name, p.brand, p.selling_price, p.main_image_url, c.name AS category_name
        INTO v_prod_row
        FROM public.products p
        LEFT JOIN public.categories c ON c.id = p.category_id
        WHERE p.id = v_prod_uuid;
      END IF;

      IF v_prod_row IS NOT NULL THEN
        v_price := COALESCE(v_prod_row.selling_price, 0);
        v_sanitized := v_sanitized || jsonb_build_object(
          'productId', v_prod_row.id::text,
          'title', left(coalesce(v_prod_row.name, 'Product'), 120),
          'brand', left(coalesce(v_prod_row.brand, ''), 60),
          'category', left(coalesce(v_prod_row.category_name, ''), 60),
          'image', left(coalesce(v_prod_row.main_image_url, ''), 400),
          'price', v_price,
          'quantity', v_qty,
          'variantLabel', left(coalesce(v_item->>'variantLabel', v_item->>'variantId', ''), 60)
        );
      ELSE
        v_price := GREATEST(0, COALESCE(NULLIF(v_item->>'price', '')::numeric, 0));
        v_sanitized := v_sanitized || jsonb_build_object(
          'productId', v_prod_id_text,
          'title', left(coalesce(v_item->>'title', 'Product'), 120),
          'brand', '',
          'category', '',
          'image', left(coalesce(v_item->>'image', ''), 400),
          'price', v_price,
          'quantity', v_qty,
          'variantLabel', left(coalesce(v_item->>'variantLabel', v_item->>'variantId', ''), 60)
        );
      END IF;

      v_total_qty := v_total_qty + v_qty;
      v_subtotal := v_subtotal + (v_price * v_qty);
    END LOOP;
  END IF;

  INSERT INTO public.visitor_carts (
    visitor_id, user_id, items, item_count, subtotal, visitor_city, visitor_region, visitor_country, updated_at
  )
  VALUES (
    v_visitor, v_uid, v_sanitized, v_total_qty, v_subtotal, v_city, v_region, v_country, now()
  )
  ON CONFLICT (visitor_id) DO UPDATE SET
    user_id = COALESCE(EXCLUDED.user_id, public.visitor_carts.user_id),
    items = EXCLUDED.items,
    item_count = EXCLUDED.item_count,
    subtotal = EXCLUDED.subtotal,
    visitor_city = COALESCE(EXCLUDED.visitor_city, public.visitor_carts.visitor_city),
    visitor_region = COALESCE(EXCLUDED.visitor_region, public.visitor_carts.visitor_region),
    visitor_country = COALESCE(EXCLUDED.visitor_country, public.visitor_carts.visitor_country),
    updated_at = now();

  IF v_uid IS NOT NULL THEN
    INSERT INTO public.carts (user_id, updated_at)
    VALUES (v_uid, now())
    ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_cart_id;

    DELETE FROM public.cart_items WHERE cart_id = v_cart_id;

    IF jsonb_array_length(v_sanitized) > 0 THEN
      INSERT INTO public.cart_items (cart_id, product_id, variant_id, quantity)
      SELECT
        v_cart_id,
        (elem->>'productId')::uuid,
        NULL,
        GREATEST(1, LEAST(50, (elem->>'quantity')::integer))
      FROM jsonb_array_elements(v_sanitized) AS elem
      WHERE (elem->>'productId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = (elem->>'productId')::uuid)
      ON CONFLICT (cart_id, product_id, variant_id) DO UPDATE SET
        quantity = GREATEST(1, LEAST(50, public.cart_items.quantity + EXCLUDED.quantity)),
        updated_at = now();
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_shopper_cart(text, jsonb, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_shopper_cart(text, jsonb, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_product_view(text, text, text, text, numeric, text, text, text, text, text, text, text, text, text, text, text, text, text, text, jsonb, text, text, text) TO anon, authenticated;

-- Also extend link_visitor_to_current_user so visitor_carts gets associated when user signs in
CREATE OR REPLACE FUNCTION public.link_visitor_to_current_user(p_visitor_id text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_visitor text := left(trim(coalesce(p_visitor_id, '')), 64);
  v_name text := NULL;
  v_email text := NULL;
  v_updated integer := 0;
BEGIN
  IF v_uid IS NULL OR length(v_visitor) < 6 OR public.is_admin(v_uid) THEN
    RETURN 0;
  END IF;

  SELECT p.full_name, coalesce(p.email, u.email)
  INTO v_name, v_email
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = v_uid;

  UPDATE public.product_views
  SET
    user_id = v_uid,
    viewer_name = coalesce(viewer_name, left(v_name, 120)),
    viewer_email = coalesce(viewer_email, left(v_email, 160))
  WHERE visitor_id = v_visitor
    AND user_id IS NULL
    AND viewed_at > now() - interval '30 days';

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  UPDATE public.visitor_carts
  SET user_id = v_uid
  WHERE visitor_id = v_visitor
    AND user_id IS NULL;

  RETURN v_updated;
END;
$function$;
