-- Cookies consent & Chrome Web Push notification system

-- 1. Server-only VAPID keypair storage (never exposed to anon/authenticated clients)
CREATE TABLE IF NOT EXISTS public.push_vapid_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  public_key TEXT NOT NULL,
  private_jwk JSONB NOT NULL,
  subject TEXT NOT NULL DEFAULT 'mailto:store@luxestore.rz.pe',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.push_vapid_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_vapid_config FROM PUBLIC, anon, authenticated;

-- 2. Browser Chrome Push subscriptions
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id TEXT NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  browser_name TEXT,
  os_name TEXT,
  city TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_active
  ON public.push_subscriptions (is_active, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_visitor
  ON public.push_subscriptions (visitor_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_admin_all ON public.push_subscriptions;
CREATE POLICY push_subscriptions_admin_all
  ON public.push_subscriptions
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3. Admin push notification broadcast log
CREATE TABLE IF NOT EXISTS public.push_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_url TEXT NOT NULL DEFAULT '/',
  image_url TEXT,
  audience TEXT NOT NULL DEFAULT 'all',
  audience_city TEXT,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  sent_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.push_campaigns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_campaigns_admin_all ON public.push_campaigns;
CREATE POLICY push_campaigns_admin_all
  ON public.push_campaigns
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4. First-party cookie consent audit log
CREATE TABLE IF NOT EXISTS public.cookie_consents (
  visitor_id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  essential BOOLEAN NOT NULL DEFAULT true,
  analytics BOOLEAN NOT NULL DEFAULT false,
  marketing BOOLEAN NOT NULL DEFAULT false,
  consent_version TEXT NOT NULL DEFAULT 'v1',
  city TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.cookie_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cookie_consents_admin_select ON public.cookie_consents;
CREATE POLICY cookie_consents_admin_select
  ON public.cookie_consents
  FOR SELECT
  USING (public.is_admin());

-- 5. SECURITY DEFINER RPCs for safe browser subscription & cookie consent updates
CREATE OR REPLACE FUNCTION public.register_push_subscription(
  p_visitor_id TEXT,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_browser_name TEXT DEFAULT NULL,
  p_os_name TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_visitor TEXT := left(trim(coalesce(p_visitor_id, '')), 64);
  v_clean_endpoint TEXT := left(trim(coalesce(p_endpoint, '')), 1024);
  v_clean_p256dh TEXT := left(trim(coalesce(p_p256dh, '')), 256);
  v_clean_auth TEXT := left(trim(coalesce(p_auth, '')), 128);
BEGIN
  IF v_clean_visitor = '' OR v_clean_endpoint = '' OR v_clean_p256dh = '' OR v_clean_auth = '' THEN
    RETURN false;
  END IF;

  IF v_clean_endpoint !~ '^https://' THEN
    RETURN false;
  END IF;

  INSERT INTO public.push_subscriptions (
    visitor_id,
    user_id,
    endpoint,
    p256dh,
    auth,
    browser_name,
    os_name,
    city,
    is_active,
    last_error,
    updated_at
  )
  VALUES (
    v_clean_visitor,
    v_uid,
    v_clean_endpoint,
    v_clean_p256dh,
    v_clean_auth,
    nullif(left(trim(coalesce(p_browser_name, '')), 64), ''),
    nullif(left(trim(coalesce(p_os_name, '')), 64), ''),
    nullif(left(trim(coalesce(p_city, '')), 80), ''),
    true,
    NULL,
    now()
  )
  ON CONFLICT (endpoint) DO UPDATE
  SET
    visitor_id = EXCLUDED.visitor_id,
    user_id = COALESCE(EXCLUDED.user_id, public.push_subscriptions.user_id),
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    browser_name = COALESCE(EXCLUDED.browser_name, public.push_subscriptions.browser_name),
    os_name = COALESCE(EXCLUDED.os_name, public.push_subscriptions.os_name),
    city = COALESCE(EXCLUDED.city, public.push_subscriptions.city),
    is_active = true,
    last_error = NULL,
    updated_at = now();

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.unregister_push_subscription(p_endpoint TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_endpoint TEXT := left(trim(coalesce(p_endpoint, '')), 1024);
BEGIN
  IF v_clean_endpoint = '' THEN
    RETURN false;
  END IF;

  UPDATE public.push_subscriptions
  SET is_active = false, updated_at = now()
  WHERE endpoint = v_clean_endpoint;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.unregister_push_subscription(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unregister_push_subscription(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_cookie_consent(
  p_visitor_id TEXT,
  p_analytics BOOLEAN,
  p_marketing BOOLEAN,
  p_consent_version TEXT DEFAULT 'v1',
  p_city TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_visitor TEXT := left(trim(coalesce(p_visitor_id, '')), 64);
  v_clean_ver TEXT := left(trim(coalesce(p_consent_version, 'v1')), 24);
BEGIN
  IF v_clean_visitor = '' THEN
    RETURN false;
  END IF;

  INSERT INTO public.cookie_consents (
    visitor_id,
    user_id,
    essential,
    analytics,
    marketing,
    consent_version,
    city,
    updated_at
  )
  VALUES (
    v_clean_visitor,
    v_uid,
    true,
    COALESCE(p_analytics, false),
    COALESCE(p_marketing, false),
    v_clean_ver,
    nullif(left(trim(coalesce(p_city, '')), 80), ''),
    now()
  )
  ON CONFLICT (visitor_id) DO UPDATE
  SET
    user_id = COALESCE(EXCLUDED.user_id, public.cookie_consents.user_id),
    essential = true,
    analytics = EXCLUDED.analytics,
    marketing = EXCLUDED.marketing,
    consent_version = EXCLUDED.consent_version,
    city = COALESCE(EXCLUDED.city, public.cookie_consents.city),
    updated_at = now();

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_cookie_consent(TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_cookie_consent(TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT) TO anon, authenticated;
