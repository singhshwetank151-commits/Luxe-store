-- Automatic FamApp / MacroDroid UPI Checkout Integration
-- Stores admin-accessible webhook secret securely in private schema and upgrades
-- reconcile_gateway_free_upi_credit to accept FamApp Android notifications (with or without UTR)
-- and late-payment recovery within 30 minutes of session expiry.

CREATE TABLE IF NOT EXISTS private.famapp_gateway_config (
  singleton_key TEXT PRIMARY KEY DEFAULT 'default',
  webhook_secret TEXT NOT NULL,
  auto_confirm_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

REVOKE ALL ON TABLE private.famapp_gateway_config FROM PUBLIC, anon, authenticated;

INSERT INTO private.famapp_gateway_config (singleton_key, webhook_secret, auto_confirm_enabled)
VALUES (
  'default',
  encode(extensions.gen_random_bytes(16), 'hex'),
  TRUE
)
ON CONFLICT (singleton_key) DO NOTHING;

-- Read secret strictly inside service_role Edge Functions
CREATE OR REPLACE FUNCTION public.get_private_famapp_webhook_secret()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT webhook_secret
  FROM private.famapp_gateway_config
  WHERE singleton_key = 'default'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_private_famapp_webhook_secret() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_private_famapp_webhook_secret() TO service_role;

-- Admin-only RPC to inspect FamApp / MacroDroid webhook config
CREATE OR REPLACE FUNCTION public.admin_get_famapp_gateway_config()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized: Administrator privileges required.';
  END IF;

  SELECT webhook_secret, auto_confirm_enabled, updated_at
  INTO v_row
  FROM private.famapp_gateway_config
  WHERE singleton_key = 'default'
  LIMIT 1;

  RETURN jsonb_build_object(
    'webhook_secret', COALESCE(v_row.webhook_secret, ''),
    'auto_confirm_enabled', COALESCE(v_row.auto_confirm_enabled, TRUE),
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_famapp_gateway_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_famapp_gateway_config() TO authenticated;

-- Admin-only RPC to rotate the FamApp / MacroDroid webhook secret
CREATE OR REPLACE FUNCTION public.admin_rotate_famapp_webhook_secret()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_next_secret TEXT := encode(extensions.gen_random_bytes(16), 'hex');
  v_updated_at TIMESTAMPTZ := NOW();
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized: Administrator privileges required.';
  END IF;

  INSERT INTO private.famapp_gateway_config (singleton_key, webhook_secret, auto_confirm_enabled, updated_at)
  VALUES ('default', v_next_secret, TRUE, v_updated_at)
  ON CONFLICT (singleton_key) DO UPDATE
  SET webhook_secret = EXCLUDED.webhook_secret,
      updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object(
    'webhook_secret', v_next_secret,
    'updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_rotate_famapp_webhook_secret() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_rotate_famapp_webhook_secret() TO authenticated;

-- Drop older 6-param signature if replacing or keep cleanly overloaded/replaced
DROP FUNCTION IF EXISTS public.reconcile_gateway_free_upi_credit(numeric, text, text, text, text, uuid);

CREATE OR REPLACE FUNCTION public.reconcile_gateway_free_upi_credit(
  p_paid_amount NUMERIC,
  p_utr_number TEXT DEFAULT NULL,
  p_payer_name TEXT DEFAULT NULL,
  p_payer_vpa TEXT DEFAULT NULL,
  p_gmail_message_id TEXT DEFAULT NULL,
  p_order_id UUID DEFAULT NULL,
  p_order_number TEXT DEFAULT NULL,
  p_source TEXT DEFAULT 'gateway_free_upi'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_utr TEXT;
  v_clean_order_no TEXT;
  v_source TEXT;
  v_event_id TEXT;
  v_paid_paise BIGINT;
  v_today_start TIMESTAMPTZ;
  v_order RECORD;
  v_payment RECORD;
BEGIN
  IF p_paid_amount IS NULL OR p_paid_amount <= 0 THEN
    RAISE EXCEPTION 'Invalid payment amount.';
  END IF;

  v_source := COALESCE(NULLIF(TRIM(p_source), ''), 'gateway_free_upi');
  v_clean_order_no := NULLIF(UPPER(TRIM(COALESCE(p_order_number, ''))), '');

  v_clean_utr := UPPER(REGEXP_REPLACE(TRIM(COALESCE(p_utr_number, '')), '[^A-Z0-9]', '', 'g'));
  IF v_clean_utr = '' THEN
    v_clean_utr := 'FAM' || UPPER(SUBSTR(MD5(COALESCE(p_gmail_message_id, p_paid_amount::TEXT || NOW()::TEXT)), 1, 13));
  ELSIF v_clean_utr !~ '^[A-Z0-9]{8,24}$' THEN
    RAISE EXCEPTION 'Invalid bank UTR reference in credit alert: %', v_clean_utr;
  END IF;

  v_paid_paise := ROUND(p_paid_amount * 100)::BIGINT;
  v_event_id := 'gf_upi:' || COALESCE(NULLIF(TRIM(p_gmail_message_id), ''), v_clean_utr);

  IF EXISTS (SELECT 1 FROM public.payment_webhook_events WHERE event_id = v_event_id) THEN
    RETURN jsonb_build_object('status', 'ignored_duplicate_message', 'event_id', v_event_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments
    WHERE UPPER(utr_reference) = v_clean_utr AND status = 'confirmed'
  ) THEN
    INSERT INTO public.payment_webhook_events (
      provider, event_id, event_type, signature_verified, processing_status, payload, error_message, processed_at
    ) VALUES (
      v_source, v_event_id, 'bank_credit_duplicate_utr', TRUE, 'ignored_duplicate',
      jsonb_build_object('amount', p_paid_amount, 'utr', v_clean_utr, 'payer', p_payer_name, 'vpa', p_payer_vpa),
      'Reference already used on a confirmed order', NOW()
    );
    RETURN jsonb_build_object('status', 'duplicate_utr_rejected', 'utr', v_clean_utr);
  END IF;

  v_today_start := (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata');

  -- Priority 1: Explicit order UUID + exact paise (including 30m late-payment grace window)
  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
      AND payment_method = 'upi_qr'
      AND payment_status IN ('pending_payment', 'payment_verification')
      AND delivery_status NOT IN ('cancelled', 'refunded')
      AND (payment_expires_at IS NULL OR payment_expires_at >= NOW() - INTERVAL '30 minutes')
      AND ROUND(COALESCE(unique_payable_amount, final_amount) * 100)::BIGINT = v_paid_paise
    FOR UPDATE;
  END IF;

  -- Priority 2: Order number from UPI remark (tn) + exact paise
  IF NOT FOUND AND v_clean_order_no IS NOT NULL THEN
    SELECT * INTO v_order
    FROM public.orders
    WHERE UPPER(order_number) = v_clean_order_no
      AND payment_method = 'upi_qr'
      AND payment_status IN ('pending_payment', 'payment_verification')
      AND delivery_status NOT IN ('cancelled', 'refunded')
      AND (payment_expires_at IS NULL OR payment_expires_at >= NOW() - INTERVAL '30 minutes')
      AND ROUND(COALESCE(unique_payable_amount, final_amount) * 100)::BIGINT = v_paid_paise
    FOR UPDATE;
  END IF;

  -- Priority 3: Oldest awaiting order today matching exact unique paisa amount (plus 30m grace window)
  IF NOT FOUND THEN
    SELECT * INTO v_order
    FROM public.orders
    WHERE payment_method = 'upi_qr'
      AND payment_status IN ('pending_payment', 'payment_verification')
      AND delivery_status NOT IN ('cancelled', 'refunded')
      AND (payment_expires_at IS NULL OR payment_expires_at >= NOW() - INTERVAL '30 minutes')
      AND created_at >= v_today_start
      AND ROUND(COALESCE(unique_payable_amount, final_amount) * 100)::BIGINT = v_paid_paise
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.payment_webhook_events (
      provider, event_id, event_type, signature_verified, processing_status, payload, error_message, processed_at
    ) VALUES (
      v_source, v_event_id, 'unmatched_bank_credit', TRUE, 'failed',
      jsonb_build_object(
        'amount', p_paid_amount,
        'paise', v_paid_paise,
        'utr', v_clean_utr,
        'payer', p_payer_name,
        'vpa', p_payer_vpa,
        'order_number', v_clean_order_no
      ),
      'No awaiting order matched exact amount ' || p_paid_amount::TEXT, NOW()
    );
    RETURN jsonb_build_object(
      'status', 'no_matching_pending_order',
      'paid_amount', p_paid_amount,
      'utr', v_clean_utr
    );
  END IF;

  IF NOT COALESCE(v_order.inventory_deducted, FALSE) THEN
    PERFORM public.deduct_order_inventory_internal(v_order.id, NULL);
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE order_id = v_order.id
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.payments
    SET
      provider = v_source,
      utr_reference = v_clean_utr,
      payer_name = COALESCE(NULLIF(TRIM(p_payer_name), ''), payer_name),
      payer_vpa = COALESCE(NULLIF(TRIM(p_payer_vpa), ''), payer_vpa),
      status = 'confirmed',
      confirmed_at = NOW(),
      raw_metadata = jsonb_build_object(
        'matched_by', CASE WHEN v_clean_order_no IS NOT NULL THEN 'order_number_and_amount' ELSE 'exact_paisa_amount' END,
        'source', v_source,
        'paid_amount', p_paid_amount,
        'utr', v_clean_utr,
        'payer_name', p_payer_name,
        'payer_vpa', p_payer_vpa,
        'gmail_message_id', p_gmail_message_id
      )
    WHERE id = v_payment.id;

    INSERT INTO public.payment_verifications (
      payment_id, order_id, user_id, utr_number, payer_upi_id, customer_note,
      verification_status, admin_remarks, submitted_at, verified_at
    )
    VALUES (
      v_payment.id, v_order.id, v_order.user_id, v_clean_utr, NULLIF(TRIM(p_payer_vpa), ''),
      'Auto-verified automatically via ' || v_source,
      'approved',
      'Automatically confirmed via live UPI payment alert (Ref: ' || v_clean_utr || ')',
      NOW(), NOW()
    )
    ON CONFLICT (payment_id) DO UPDATE
    SET
      utr_number = EXCLUDED.utr_number,
      payer_upi_id = COALESCE(EXCLUDED.payer_upi_id, public.payment_verifications.payer_upi_id),
      verification_status = 'approved',
      admin_remarks = EXCLUDED.admin_remarks,
      verified_at = NOW();
  END IF;

  UPDATE public.orders
  SET
    payment_status = 'confirmed',
    delivery_status = 'confirmed',
    payment_reference = v_clean_utr,
    confirmed_at = NOW()
  WHERE id = v_order.id;

  INSERT INTO public.order_status_history (
    order_id, previous_payment_status, new_payment_status,
    previous_delivery_status, new_delivery_status, note
  )
  VALUES (
    v_order.id, v_order.payment_status, 'confirmed',
    v_order.delivery_status, 'confirmed',
    'UPI payment automatically verified (' || v_source || ', Ref: ' || v_clean_utr || ').'
  );

  INSERT INTO public.payment_webhook_events (
    provider, event_id, order_id, event_type, signature_verified, processing_status, payload, processed_at
  )
  VALUES (
    v_source, v_event_id, v_order.id, 'bank_credit_matched', TRUE, 'processed',
    jsonb_build_object(
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'paid_amount', p_paid_amount,
      'utr', v_clean_utr,
      'payer_name', p_payer_name,
      'payer_vpa', p_payer_vpa,
      'message_id', p_gmail_message_id
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'status', 'confirmed',
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'paid_amount', p_paid_amount,
    'utr', v_clean_utr
  );
END;
$$;
