-- Apply random small UPI paisa discount ONLY when two or more active buyers
-- are concurrently paying the exact same amount; otherwise keep the exact base amount.

CREATE OR REPLACE FUNCTION public.allocate_unique_upi_amount(p_base_amount numeric)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_base_paise BIGINT;
  v_window_paise INTEGER := 899;
  v_min_paise BIGINT;
  v_candidate_paise BIGINT;
  v_stale_cutoff TIMESTAMPTZ;
  v_available_paise BIGINT[];
BEGIN
  PERFORM pg_advisory_xact_lock(99711001);

  SELECT COALESCE(gateway_free_max_paise_window, 899)
  INTO v_window_paise
  FROM public.store_settings
  WHERE singleton_key = 'default'
  LIMIT 1;

  v_base_paise := ROUND(p_base_amount * 100)::BIGINT;
  v_min_paise := GREATEST(1, v_base_paise - v_window_paise);
  v_stale_cutoff := NOW() - INTERVAL '45 minutes';

  -- Mark stale unpaid UPI payment rows older than 45 minutes as expired
  UPDATE public.payments p
  SET status = 'expired',
      updated_at = NOW()
  FROM public.orders o
  WHERE p.order_id = o.id
    AND o.payment_method = 'upi_qr'
    AND o.payment_status = 'pending_payment'
    AND p.status = 'pending'
    AND o.created_at < v_stale_cutoff;

  -- Solo buyer: return exact invoice amount (zero random discount)
  IF NOT EXISTS (
    SELECT 1
    FROM public.orders o
    WHERE o.payment_method = 'upi_qr'
      AND o.delivery_status NOT IN ('cancelled', 'refunded')
      AND ROUND(COALESCE(o.unique_payable_amount, o.final_amount) * 100)::BIGINT = v_base_paise
      AND o.created_at >= v_stale_cutoff
      AND o.payment_status IN ('pending_payment', 'payment_verification')
  ) THEN
    RETURN ROUND((v_base_paise::NUMERIC / 100.0), 2);
  END IF;

  -- Concurrent collision: two or more active buyers are paying this exact amount at the same time.
  -- Allocate a random small discounted non-.00 amount not currently held by another active buyer.
  SELECT ARRAY(
    SELECT s.p
    FROM generate_series(v_min_paise, GREATEST(v_min_paise, v_base_paise - 1)) AS s(p)
    WHERE (s.p % 100) <> 0
      AND NOT EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.payment_method = 'upi_qr'
          AND o.delivery_status NOT IN ('cancelled', 'refunded')
          AND ROUND(COALESCE(o.unique_payable_amount, o.final_amount) * 100)::BIGINT = s.p
          AND o.created_at >= v_stale_cutoff
          AND o.payment_status IN ('pending_payment', 'payment_verification')
      )
  ) INTO v_available_paise;

  IF v_available_paise IS NULL OR array_length(v_available_paise, 1) IS NULL THEN
    RAISE EXCEPTION 'All gateway-free UPI payment slots in this price bracket are currently active. Please try again in a few minutes.';
  END IF;

  v_candidate_paise := v_available_paise[1 + floor(random() * array_length(v_available_paise, 1))::INTEGER];
  RETURN ROUND((v_candidate_paise::NUMERIC / 100.0), 2);
END;
$function$;
