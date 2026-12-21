const SITE_ORIGIN = 'https://luxestore.rz.pe';
const DEFAULT_TITLE = 'Luxe Store | Luxury Watches, Perfumes, Purses & Style';
const DEFAULT_DESCRIPTION =
  "Shop curated men's & women's watches, perfumes, purses, goggles, shoes, and clothing at Luxe Store with insured delivery.";
const DEFAULT_IMAGE = `${SITE_ORIGIN}/hero-collection.png`;

function setMetaTag(attrName, attrValue, content) {
  let el = document.head.querySelector(`meta[${attrName}="${attrValue}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonicalLink(url) {
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', url);
}

function resolveAbsoluteUrl(urlOrPath) {
  const clean = String(urlOrPath || '').trim();
  if (!clean) return DEFAULT_IMAGE;
  if (/^https:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) return `${SITE_ORIGIN}${clean}`;
  return DEFAULT_IMAGE;
}

export function buildRouteSeo(route, product) {
  const view = route?.view || 'home';

  if (view === 'categories') {
    return {
      title: 'Categories | Luxe Store',
      description:
        "Browse Luxe Store departments including men's & women's watches, perfumes, leather purses, goggles, shoes, and clothing.",
      canonical: `${SITE_ORIGIN}/categories`,
      image: DEFAULT_IMAGE,
      robots: 'index, follow',
    };
  }

  if (view === 'collection') {
    return {
      title: 'Collection | Luxe Store',
      description:
        "Browse curated Luxe Store collections across watches, perfumes, men's & women's purses, goggles, shoes, and clothing.",
      canonical: `${SITE_ORIGIN}/collection`,
      image: DEFAULT_IMAGE,
      robots: 'index, follow',
    };
  }

  if (view === 'product' && product) {
    return {
      title: `${product.title} | Luxe Store`,
      description:
        product.shortDescription ||
        product.description ||
        DEFAULT_DESCRIPTION,
      canonical: `${SITE_ORIGIN}/product/${encodeURIComponent(product.slug || product.id)}`,
      image: resolveAbsoluteUrl(product.image),
      robots: 'index, follow',
    };
  }

  if (view === 'admin' || view === 'signin' || view === 'profile' || view === 'account' || view === 'cart' || view === 'checkout') {
    return {
      title: view === 'admin' ? 'Restricted Console | Luxe Store' : 'Account & Checkout | Luxe Store',
      description: DEFAULT_DESCRIPTION,
      canonical: `${SITE_ORIGIN}/`,
      image: DEFAULT_IMAGE,
      robots: 'noindex, nofollow',
    };
  }

  return {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    canonical: `${SITE_ORIGIN}/`,
    image: DEFAULT_IMAGE,
    robots: 'index, follow',
  };
}

export function applyDocumentSeo(route, product) {
  if (typeof document === 'undefined') return;
  const seo = buildRouteSeo(route, product);

  document.title = seo.title;
  setMetaTag('name', 'description', seo.description);
  setMetaTag('name', 'robots', seo.robots);
  setCanonicalLink(seo.canonical);
  setMetaTag('property', 'og:title', seo.title);
  setMetaTag('property', 'og:description', seo.description);
  setMetaTag('property', 'og:url', seo.canonical);
  setMetaTag('property', 'og:image', seo.image);
  setMetaTag('name', 'twitter:title', seo.title);
  setMetaTag('name', 'twitter:description', seo.description);
  setMetaTag('name', 'twitter:image', seo.image);
}
