-- Detailed First-Party Visitor, Session, Attribution, Environment & Journey Tracking
-- Safe, backward-compatible migration extending public.product_views

ALTER TABLE public.product_views
  ADD COLUMN IF NOT EXISTS session_id text,
  ADD COLUMN IF NOT EXISTS os_name text,
  ADD COLUMN IF NOT EXISTS browser_name text,
  ADD COLUMN IF NOT EXISTS screen_size text,
  ADD COLUMN IF NOT EXISTS timezone_name text,
  ADD COLUMN IF NOT EXISTS language_code text,
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text,
  ADD COLUMN IF NOT EXISTS entry_referrer text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.product_views
  DROP CONSTRAINT IF EXISTS product_views_event_type_check;

ALTER TABLE public.product_views
  ADD CONSTRAINT product_views_event_type_check
  CHECK (
    event_type IN (
      'product_view',
      'lookbook_focus',
      'add_to_cart',
      'checkout_start',
      'page_view',
      'filter_change',
      'media_interact',
      'support_click',
      'order_submitted'
    )
  );

CREATE INDEX IF NOT EXISTS idx_product_views_session_id
  ON public.product_views (session_id, viewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_product_views_event_type
  ON public.product_views (event_type, viewed_at DESC);

DROP FUNCTION IF EXISTS public.record_product_view(text, text, text, text, numeric, text, text, text, text);

CREATE OR REPLACE FUNCTION public.record_product_view(
  p_visitor_id text,
  p_product_id text,
  p_product_slug text DEFAULT NULL,
  p_product_title text DEFAULT 'Untitled Timepiece',
  p_product_price numeric DEFAULT NULL,
  p_event_type text DEFAULT 'product_view',
  p_device_type text DEFAULT 'desktop',
  p_referrer_host text DEFAULT NULL,
  p_page_path text DEFAULT NULL,
  p_session_id text DEFAULT NULL,
  p_os_name text DEFAULT NULL,
  p_browser_name text DEFAULT NULL,
  p_screen_size text DEFAULT NULL,
  p_timezone_name text DEFAULT NULL,
  p_language_code text DEFAULT NULL,
  p_utm_source text DEFAULT NULL,
  p_utm_medium text DEFAULT NULL,
  p_utm_campaign text DEFAULT NULL,
  p_entry_referrer text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_visitor text := left(trim(coalesce(p_visitor_id, '')), 64);
  v_product_id text := left(trim(coalesce(p_product_id, '')), 120);
  v_event text := coalesce(nullif(trim(p_event_type), ''), 'product_view');
  v_session text := nullif(left(trim(coalesce(p_session_id, '')), 64), '');
  v_name text := NULL;
  v_email text := NULL;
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
    metadata
  )
  VALUES (
    v_visitor,
    v_session,
    v_uid,
    left(v_name, 120),
    left(v_email, 160),
    v_product_id,
    left(trim(coalesce(p_product_slug, '')), 120),
    left(coalesce(nullif(trim(p_product_title), ''), 'Untitled Timepiece'), 140),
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
    v_safe_meta
  )
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_product_view(
  text, text, text, text, numeric, text, text, text, text,
  text, text, text, text, text, text, text, text, text, text, jsonb
) TO anon, authenticated;
