import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import { CatalogProvider } from './context/CatalogContext';
import { CartProvider } from './context/CartContext';
import { RouterProvider } from './context/RouterContext';
import { useRouter, useCatalog } from './context/storeHooks';
import { applyDocumentSeo } from './lib/seo';
import { trackPageView } from './lib/analytics';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { PageLoader, TopProgressBar } from './components/PageLoader';
import { PageSkeleton } from './components/PageSkeleton';
import { SupportButton } from './components/SupportButton';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { recordLastDepartmentCookie } from './lib/cookies';

const CategoriesPage = lazy(() =>
  import('./components/CategoriesPage').then((m) => ({ default: m.CategoriesPage }))
);
const RunwayLookbook = lazy(() =>
  import('./components/RunwayLookbook').then((m) => ({ default: m.RunwayLookbook }))
);
const ProductDetailPage = lazy(() =>
  import('./components/ProductDetailPage').then((m) => ({ default: m.ProductDetailPage }))
);
const CartPage = lazy(() => import('./components/CartPage').then((m) => ({ default: m.CartPage })));
const CheckoutPage = lazy(() =>
  import('./components/CheckoutPage').then((m) => ({ default: m.CheckoutPage }))
);
const AuthPage = lazy(() => import('./components/AuthPage').then((m) => ({ default: m.AuthPage })));
const AdminPanel = lazy(() =>
  import('./components/AdminPanel').then((m) => ({ default: m.AdminPanel }))
);

function AppRoutes() {
  const { route } = useRouter();
  const { products, refreshCatalog } = useCatalog();
  const prevViewRef = useRef(route.view);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  const [bootStage, setBootStage] = useState('visible'); // 'visible' | 'exiting' | 'done'

  useEffect(() => {
    if (prevViewRef.current === 'admin' && route.view !== 'admin') {
      refreshCatalog({ silent: true });
    }
    prevViewRef.current = route.view;
  }, [route.view, refreshCatalog]);

  useEffect(() => {
    const activeProduct =
      route.view === 'product' && route.productId
        ? products.find(
            (p) =>
              p.id === route.productId ||
              p.slug === route.productId ||
              p.sku === route.productId
          ) || null
        : null;
    applyDocumentSeo(route, activeProduct);
  }, [route, products]);

  useEffect(() => {
    trackPageView(route.view);
    if (route.view === 'collection' && route.categorySlug) {
      recordLastDepartmentCookie(route.categorySlug);
    }
  }, [route.view, route.categorySlug]);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setBootStage('done');
      return undefined;
    }
    const exitTimer = window.setTimeout(() => setBootStage('exiting'), 620);
    const doneTimer = window.setTimeout(() => setBootStage('done'), 900);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const routeKey = `${route.view}:${route.categorySlug || ''}:${route.productId || ''}:${route.searchQuery || ''}`;

  return (
    <>
      <TopProgressBar routeKey={routeKey} />
      {bootStage !== 'done' && (
        <PageLoader
          label="Loading Luxe Store"
          exiting={bootStage === 'exiting'}
        />
      )}
      <Header />
      {isOffline && (
        <div className="offline-banner" role="status" aria-live="polite">
          You are offline. Changes will not save until connection returns.
        </div>
      )}
      <Suspense fallback={<PageSkeleton view={route.view} />}>
        {route.view === 'categories' && <CategoriesPage />}
        {route.view === 'collection' && (
          <main>
            <RunwayLookbook
              initialCategorySlug={route.categorySlug}
              initialSearchQuery={route.searchQuery || ''}
            />
          </main>
        )}
        {route.view === 'product' && <ProductDetailPage productId={route.productId} />}
        {route.view === 'cart' && <CartPage key="cart" initialMode="cart" />}
        {route.view === 'checkout' && <CheckoutPage />}
        {route.view === 'admin' && <AdminPanel />}
        {(route.view === 'signin' || route.view === 'profile' || route.view === 'account') && (
          <AuthPage />
        )}
        {route.view === 'home' && <Hero />}
      </Suspense>
      {route.view !== 'admin' && (
        <>
          <CookieConsentBanner
            hasMobileBottomBar={
              route.view === 'product' || route.view === 'cart' || route.view === 'checkout'
            }
          />
          <SupportButton
            hasMobileBottomBar={
              route.view === 'product' || route.view === 'cart' || route.view === 'checkout'
            }
          />
        </>
      )}
    </>
  );
}

function App() {
  return (
    <RouterProvider>
      <AuthProvider>
        <CatalogProvider>
          <CartProvider>
            <AppRoutes />
          </CartProvider>
        </CatalogProvider>
      </AuthProvider>
    </RouterProvider>
  );
}

export default App;
