import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CircleUserRound,
  ShoppingBasket,
  Home,
  LayoutGrid,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth, useCart, useRouter } from '../context/storeHooks';
import { ADMIN_ROUTE_PATH } from '../lib/adminRoute';
import { withBase } from '../lib/basePath';
import { SearchModal } from './SearchModal';

export function Header() {
  const { route, navigate } = useRouter();
  const { cartCount } = useCart();
  const { isAuthenticated, user } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchBtnRef = useRef(null);

  // Close mobile drawer whenever route changes (including browser back/forward)
  useEffect(() => {
    setMobileMenuOpen(false);
    setSearchOpen(false);
  }, [route.view, route.productId, route.categorySlug, route.searchQuery]);

  const handleOpenSearch = useCallback(() => {
    setMobileMenuOpen(false);
    setSearchOpen(true);
  }, []);

  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if (route.view === 'admin') return;
      const target = e.target;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditable) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleOpenSearch();
      } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        handleOpenSearch();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [handleOpenSearch, route.view]);

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    const handleResize = () => {
      if (window.innerWidth > 767) {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [mobileMenuOpen]);

  const handleLinkClick = (e, target) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    navigate(target);
  };

  const handleLogoClick = () => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
      setMobileMenuOpen((prev) => !prev);
    } else {
      navigate('/');
    }
  };

  const handleMobileNavigate = (target) => {
    setMobileMenuOpen(false);
    navigate(target);
  };

  const isHome = route.view === 'home';

  return (
    <>
      <header
        className={`site-header ${isHome ? 'is-home' : 'is-interior'} ${
          mobileMenuOpen && !isHome ? 'is-menu-open' : ''
        }`}
      >
        {isHome && (
          <button
            type="button"
            className="header-home-wordmark"
            aria-label="Luxe Store Home"
            onClick={() => navigate('/')}
          >
            Luxe Store
          </button>
        )}

        {!isHome && (
          <button
            type="button"
            className={`logo-grid ${mobileMenuOpen ? 'is-open' : ''}`}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-left-header"
            onClick={handleLogoClick}
          >
            <span className="logo-dot" />
            <span className="logo-dot" />
            <span className="logo-dot" />
            <span className="logo-dot" />
          </button>
        )}

        {isHome && (
          <button
            type="button"
            className="header-home-wordmark"
            aria-label="Luxe Store Home"
            onClick={() => navigate('/')}
          >
            Luxe Store
          </button>
        )}

        {!isHome && (
          <button
            type="button"
            className="mobile-header-brand"
            aria-label="Luxe Store Home"
            onClick={() => handleMobileNavigate('/')}
          >
            Luxe Store
          </button>
        )}

        <nav className="nav-links" aria-label="Main Navigation">
          <a
            href={withBase('/')}
            className={`nav-link ${isHome ? 'is-active' : ''}`}
            onClick={(e) => handleLinkClick(e, '/')}
          >
            Home
          </a>
          <a
            href={withBase('/categories')}
            className={`nav-link ${
              route.view === 'categories' || route.view === 'collection' || route.view === 'product'
                ? 'is-active'
                : ''
            }`}
            onClick={(e) => handleLinkClick(e, '/categories')}
          >
            Collection
          </a>
        </nav>

        <div className="header-actions">
          {user?.isAdmin && (
            <button
              type="button"
              className={`header-auth-btn header-desktop-only ${route.view === 'admin' ? 'is-active' : ''}`}
              aria-label="Admin Console"
              onClick={() => navigate(ADMIN_ROUTE_PATH)}
            >
              <span>Admin</span>
            </button>
          )}
          <button
            ref={searchBtnRef}
            type="button"
            className={`header-auth-btn header-search-btn ${searchOpen ? 'is-active' : ''}`}
            aria-label="Search catalog"
            aria-expanded={searchOpen}
            aria-controls="luxe-search-dialog"
            onClick={handleOpenSearch}
          >
            <Search size={16} strokeWidth={1.5} />
            <span className="header-search-label">Search</span>
          </button>
          <button
            type="button"
            className={`header-auth-btn header-desktop-only ${
              isAuthenticated
                ? route.view === 'profile'
                  ? 'is-active'
                  : ''
                : route.view === 'signin'
                ? 'is-active'
                : ''
            }`}
            aria-label={isAuthenticated ? `Profile (${user?.fullName || user?.email})` : 'Sign in'}
            onClick={() => navigate(isAuthenticated ? '/profile' : '/signin')}
          >
            <CircleUserRound size={16} strokeWidth={1.5} />
            <span>{isAuthenticated ? 'Profile' : 'Sign in'}</span>
            {isAuthenticated && <span className="account-active-inline-dot" aria-hidden="true" />}
          </button>

          {isHome && (
          <button
            type="button"
            className="header-home-wordmark"
            aria-label="Luxe Store Home"
            onClick={() => navigate('/')}
          >
            Luxe Store
          </button>
        )}

        {!isHome && (
            <button
              type="button"
              className={`icon-btn mobile-interior-account-btn ${
                route.view === 'signin' || route.view === 'profile' || route.view === 'account'
                  ? 'is-active'
                  : ''
              }`}
              aria-label={isAuthenticated ? 'Profile' : 'Sign in'}
              onClick={() => handleMobileNavigate(isAuthenticated ? '/profile' : '/signin')}
            >
              <CircleUserRound size={18} strokeWidth={1.5} />
              {isAuthenticated && <span className="account-active-corner-dot" aria-hidden="true" />}
            </button>
          )}

          <button
            type="button"
            className="icon-btn icon-btn-basket"
            aria-label={`Bag${cartCount > 0 ? `, ${cartCount} items` : ''}`}
            onClick={() => handleMobileNavigate('/cart')}
          >
            <ShoppingBasket size={18} strokeWidth={1.5} />
            {cartCount > 0 && (
              <span className="basket-count-badge" data-testid="cart-count">
                {cartCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Phone-only left-side header panel connected to the 4-dot button on inner pages (hidden on PC & Home) */}
      {!isHome && (
        <>
          <div
            className={`mobile-nav-backdrop ${mobileMenuOpen ? 'is-open' : ''}`}
            aria-hidden={!mobileMenuOpen}
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside
            id="mobile-left-header"
            className={`mobile-nav-drawer ${mobileMenuOpen ? 'is-open' : ''}`}
            aria-label="Mobile Navigation"
            aria-hidden={!mobileMenuOpen}
          >
            <div className="mobile-nav-top">
              <span className="mobile-nav-brand">Luxe Store</span>
              <button
                type="button"
                className="mobile-nav-close"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <nav className="mobile-nav-list" aria-label="Mobile Menu Links">
              <button
                type="button"
                className={`mobile-nav-item ${route.view === 'home' ? 'is-active' : ''}`}
                onClick={() => handleMobileNavigate('/')}
              >
                <Home size={16} strokeWidth={1.5} />
                <span>Home</span>
              </button>

              <button
                type="button"
                className={`mobile-nav-item ${
                  route.view === 'categories' || route.view === 'collection' || route.view === 'product'
                    ? 'is-active'
                    : ''
                }`}
                onClick={() => handleMobileNavigate('/categories')}
              >
                <LayoutGrid size={16} strokeWidth={1.5} />
                <span>Collection</span>
              </button>

              <button
                type="button"
                className="mobile-nav-item"
                onClick={handleOpenSearch}
              >
                <Search size={16} strokeWidth={1.5} />
                <span>Search</span>
              </button>

              <button
                type="button"
                className={`mobile-nav-item ${
                  route.view === 'cart' || route.view === 'checkout' ? 'is-active' : ''
                }`}
                onClick={() => handleMobileNavigate('/cart')}
              >
                <ShoppingBasket size={16} strokeWidth={1.5} />
                <span>Bag</span>
                {cartCount > 0 && <span className="mobile-nav-badge">{cartCount}</span>}
              </button>

              <button
                type="button"
                className={`mobile-nav-item ${
                  route.view === 'signin' || route.view === 'profile' || route.view === 'account'
                    ? 'is-active'
                    : ''
                }`}
                onClick={() => handleMobileNavigate(isAuthenticated ? '/profile' : '/signin')}
              >
                <CircleUserRound size={16} strokeWidth={1.5} />
                <span>{isAuthenticated ? 'Profile' : 'Sign in'}</span>
                {isAuthenticated && <span className="account-active-inline-dot" aria-hidden="true" />}
              </button>

              {user?.isAdmin && (
                <button
                  type="button"
                  className={`mobile-nav-item ${route.view === 'admin' ? 'is-active' : ''}`}
                  onClick={() => handleMobileNavigate(ADMIN_ROUTE_PATH)}
                >
                  <ShieldCheck size={16} strokeWidth={1.5} />
                  <span>Admin</span>
                </button>
              )}
            </nav>

            <div className="mobile-nav-foot">
              <span>Curated luxury boutique</span>
            </div>
          </aside>
        </>
      )}

      <SearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        initialQuery={route.searchQuery || ''}
        returnFocusRef={searchBtnRef}
      />
    </>
  );
}
