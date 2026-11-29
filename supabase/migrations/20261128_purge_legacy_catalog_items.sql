-- Clean up legacy non-watch categories, perfumes, miscategorized items, and ₹1,249–₹2,249 replica/branded listings
-- Run this once in Supabase Dashboard -> SQL Editor to keep your database aligned with the storefront catalog.

-- 1. Deactivate non-watch categories ("Men's Purses", "Goggles", perfumes, etc.)
UPDATE public.categories
SET is_active = false
WHERE name ~* '(perfume|fragrance|goggles?|sunglass|eyewear|purses?|wallets?|handbags?|belts?|shoes?|footwear)';

-- 2. Deactivate products in non-watch categories, perfumes, missing-image items, or low-tier ₹1,249–₹2,249 replica listings
UPDATE public.products p
SET status = 'inactive'
WHERE
  p.selling_price < 5000
  OR p.main_image_url IS NULL
  OR trim(p.main_image_url) = ''
  OR p.name ~* '(perfume|fragrance|attar|eau\s+de|goggles?|sunglass|purses?|wallets?|masserati|maserati|rolex|patek|audemars|hublot|omega|tissot|fossil|armani|gucci|rado|cartier|tag\s*heuer|casio|g-?shock|diesel|michael\s*kors|versace|dior|chanel|creed|lattafa|first\s*copy|replica)'
  OR coalesce(p.brand, '') ~* '(masserati|maserati|rolex|patek|audemars|hublot|omega|tissot|fossil|armani|gucci|rado|cartier|tag\s*heuer|casio|diesel|dior|chanel|creed|lattafa)'
  OR p.category_id IN (
    SELECT id FROM public.categories
    WHERE name ~* '(perfume|fragrance|goggles?|sunglass|eyewear|purses?|wallets?|handbags?|belts?|shoes?|footwear)'
  );

-- 3. Fix any "Masserati" typos on archived records for clean admin history
UPDATE public.products
SET
  name = regexp_replace(name, 'Masserati', 'Maserati', 'gi'),
  brand = regexp_replace(coalesce(brand, ''), 'Masserati', 'Maserati', 'gi')
WHERE name ~* 'masserati' OR coalesce(brand, '') ~* 'masserati';

-- 4. Unify warranty wording across product specifications to 2-Year Mechanical Warranty
UPDATE public.product_specifications
SET spec_value = regexp_replace(spec_value, '5[\s-]*year(\s+international)?\s+warranty', '2-Year Mechanical Warranty', 'gi')
WHERE spec_value ~* '5[\s-]*year';
