-- Applied to live Supabase project `youixtxcfluaskmylqmp` via `harden_storage_and_rls_followup`.
-- Guarded with pg_policies checks so fresh-database bootstraps skip missing optional policies cleanly.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Guest read own uploaded payment proof'
  ) THEN
    ALTER POLICY "Guest read own uploaded payment proof"
      ON storage.objects
      TO authenticated
      USING (false);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Authenticated users upload own avatar') THEN
    ALTER POLICY "Authenticated users upload own avatar" ON storage.objects TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Authenticated users upload own payment proof') THEN
    ALTER POLICY "Authenticated users upload own payment proof" ON storage.objects TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Customers read own payment proofs or admin reads all') THEN
    ALTER POLICY "Customers read own payment proofs or admin reads all" ON storage.objects TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'addresses' AND policyname = 'addresses_customer_own') THEN
    ALTER POLICY addresses_customer_own ON public.addresses TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'carts' AND policyname = 'carts_customer_own') THEN
    ALTER POLICY carts_customer_own ON public.carts TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cart_items' AND policyname = 'cart_items_customer_own') THEN
    ALTER POLICY cart_items_customer_own ON public.cart_items TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'wishlists' AND policyname = 'wishlists_customer_own') THEN
    ALTER POLICY wishlists_customer_own ON public.wishlists TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'wishlist_items' AND policyname = 'wishlist_items_customer_own') THEN
    ALTER POLICY wishlist_items_customer_own ON public.wishlist_items TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_insert_own') THEN
    ALTER POLICY profiles_insert_own ON public.profiles TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_select_own_or_admin') THEN
    ALTER POLICY profiles_select_own_or_admin ON public.profiles TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_update_own_or_admin') THEN
    ALTER POLICY profiles_update_own_or_admin ON public.profiles TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_own_or_admin') THEN
    ALTER POLICY orders_select_own_or_admin ON public.orders TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'order_items' AND policyname = 'order_items_select_own_or_admin') THEN
    ALTER POLICY order_items_select_own_or_admin ON public.order_items TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'order_status_history' AND policyname = 'order_status_history_select_own_or_admin') THEN
    ALTER POLICY order_status_history_select_own_or_admin ON public.order_status_history TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payments' AND policyname = 'payments_select_own_or_admin') THEN
    ALTER POLICY payments_select_own_or_admin ON public.payments TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payment_verifications' AND policyname = 'payment_verifications_select_own_or_admin') THEN
    ALTER POLICY payment_verifications_select_own_or_admin ON public.payment_verifications TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_roles' AND policyname = 'user_roles_select_own_or_admin') THEN
    ALTER POLICY user_roles_select_own_or_admin ON public.user_roles TO authenticated;
  END IF;
END $$;

UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'store-assets';
