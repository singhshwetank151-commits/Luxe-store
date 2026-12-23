import { useCallback, useEffect, useMemo, useState } from 'react';
import { stripBase, withBase } from '../lib/basePath';
import { isAdminRoutePath } from '../lib/adminRoute';
import { isSafeRoutePath } from '../lib/security';
import { sanitizeSearchQuery } from '../lib/search';
import { RouterContext } from './storeHooks';

function parseSearchQueryParam(search = '') {
  if (!search) return '';
  const queryString = search.startsWith('?') ? search.slice(1) : search;
  if (!queryString) return '';
  try {
    return sanitizeSearchQuery(new URLSearchParams(queryString).get('q') || '');
  } catch {
    return '';
  }
}

export function normalizeRoute(pathname, hash = '', search = '') {
  const stripped = stripBase(pathname);
  const path = stripped && stripped !== '/' ? stripped : '';
  const searchQuery = parseSearchQueryParam(search);

  if (isAdminRoutePath(path)) {
    return { view: 'admin', productId: null, categorySlug: null, searchQuery: '' };
  }
  if (path === '/categories' || path.startsWith('/categories/') || hash === '#categories') {
    return { view: 'categories', productId: null, categorySlug: null, searchQuery };
  }
  if (path.startsWith('/collection/')) {
    const slug = decodeURIComponent(path.replace('/collection/', '').split('/')[0] || '');
    return { view: 'collection', productId: null, categorySlug: slug || null, searchQuery };
  }
  if (path.startsWith('/collection') || hash === '#collection') {
    return { view: 'collection', productId: null, categorySlug: null, searchQuery };
  }
  if (path.startsWith('/cart') || hash === '#cart') {
    return { view: 'cart', productId: null, categorySlug: null, searchQuery: '' };
  }
  if (path.startsWith('/checkout') || hash === '#checkout') {
    return { view: 'checkout', productId: null, categorySlug: null, searchQuery: '' };
  }
  if (path.startsWith('/signin') || hash === '#signin') {
    return { view: 'signin', productId: null, categorySlug: null, searchQuery: '' };
  }
  if (path.startsWith('/profile') || hash === '#profile') {
    return { view: 'profile', productId: null, categorySlug: null, searchQuery: '' };
  }
  if (path.startsWith('/account') || hash === '#account') {
    return { view: 'account', productId: null, categorySlug: null, searchQuery: '' };
  }
  if (path.startsWith('/product/')) {
    const id = decodeURIComponent(path.replace('/product/', '').split('/')[0]);
    return { view: 'product', productId: id || null, categorySlug: null, searchQuery: '' };
  }
  if (hash && hash.startsWith('#product/')) {
    const id = decodeURIComponent(hash.replace('#product/', '').split('/')[0]);
    return { view: 'product', productId: id || null, categorySlug: null, searchQuery: '' };
  }
  return { view: 'home', productId: null, categorySlug: null, searchQuery };
}

export function RouterProvider({ children }) {
  const [route, setRoute] = useState(() =>
    normalizeRoute(window.location.pathname, window.location.hash, window.location.search)
  );

  // Silently scrub predictable /admin or #admin probe URLs back to home
  useEffect(() => {
    const stripped = stripBase(window.location.pathname);
    if (
      stripped === '/admin' ||
      stripped.startsWith('/admin/') ||
      window.location.hash === '#admin'
    ) {
      window.history.replaceState({}, '', withBase('/'));
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const stripped = stripBase(window.location.pathname);
      if (stripped === '/admin' || stripped.startsWith('/admin/')) {
        window.history.replaceState({}, '', withBase('/'));
      }
      setRoute(
        normalizeRoute(window.location.pathname, window.location.hash, window.location.search)
      );
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onPopState);
    };
  }, []);

  const navigate = useCallback((to, options = {}) => {
    const target = isSafeRoutePath(to) ? to.trim() : '/';
    const qIndex = target.indexOf('?');
    const baseTarget = qIndex >= 0 ? target.slice(0, qIndex) || '/' : target;
    const searchPart = qIndex >= 0 ? target.slice(qIndex) : '';
    const browserPath = `${withBase(baseTarget)}${searchPart}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== browserPath) {
      if (options.replace) {
        window.history.replaceState({}, '', browserPath);
      } else {
        window.history.pushState({}, '', browserPath);
      }
    }
    setRoute(normalizeRoute(baseTarget, '', searchPart));
    if (!options.preserveScroll) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const value = useMemo(() => ({ route, navigate }), [route, navigate]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}
