-- Remove instant-verify paisa discount completely: always charge the exact order total.

CREATE OR REPLACE FUNCTION public.allocate_unique_upi_amount(p_base_amount numeric)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF p_base_amount IS NULL OR p_base_amount <= 0 THEN
    RAISE EXCEPTION 'Invalid payment amount.';
  END IF;
  RETURN ROUND(p_base_amount, 2);
END;
$function$;
