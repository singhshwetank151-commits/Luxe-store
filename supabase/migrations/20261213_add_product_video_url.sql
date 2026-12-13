-- Ensure products.video_url exists in all environments for storefront queries and admin product writes
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS video_url text;
