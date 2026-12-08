import { useCallback, useEffect, useState } from 'react';

/**
 * The app is served from Vite's `BASE_URL` — `/` in production, or a sub-path
 * such as `/portfolio/`. Routes are the path that follows that base.
 */
const BASE = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');

/**
 * Accepts a pathname (`/commissions/`), a route (`commissions`) or a legacy
 * hash (`#/commissions`) and returns the bare route (`commissions`, or `''`
 * for the home page).
 */
export const normalizeRoute = (raw: string): string => {
  let path = raw.replace(/^#\/?/, '');
  if (BASE && (path === BASE || path.startsWith(`${BASE}/`))) {
    path = path.slice(BASE.length);
  }
  return path.replace(/^\/+/, '').replace(/\/+$/, '');
};

/** The inverse: a real, shareable path for a route. */
export const routeHref = (route: string): string => {
  const path = normalizeRoute(route);
  return path === '' ? `${BASE}/` : `${BASE}/${path}`;
};

const currentRoute = (): string => normalizeRoute(window.location.pathname);

/**
 * History-API router, so pages live at real URLs (`/commissions`) instead of
 * behind a fragment. Links carry a real `href` and a `data-route` attribute:
 * the `href` keeps them shareable and middle-clickable, while the attribute
 * lets a plain left click be intercepted here so navigation stays client-side.
 *
 * Legacy `#/commissions` links are rewritten to the path equivalent on first
 * load, so old bookmarks still land on the right page.
 */
export function usePathRoute(): [string, (route: string) => void] {
  const [route, setRoute] = useState(currentRoute);

  const navigate = useCallback((next: string) => {
    const normalized = normalizeRoute(next);
    const href = routeHref(normalized);
    if (window.location.pathname === href) {
      setRoute(normalized);
      return;
    }
    window.history.pushState({}, '', href + window.location.search);
    setRoute(normalized);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  // A `#/route` bookmark swaps its fragment for the path, once, without adding
  // a history entry.
  useEffect(() => {
    const legacy = window.location.hash;
    if (!legacy.startsWith('#/')) return;
    window.history.replaceState(
      {},
      '',
      routeHref(legacy) + window.location.search,
    );
    setRoute(normalizeRoute(legacy));
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(currentRoute());
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    };

    // Modified clicks, middle clicks and new-tab clicks keep the browser's own
    // behaviour; only a plain left click on an in-app route is intercepted.
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest?.(
        'a[data-route]',
      ) as HTMLAnchorElement | null;
      if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
      if (anchor.origin !== window.location.origin) return;
      event.preventDefault();
      navigate(anchor.dataset.route ?? '');
    };

    window.addEventListener('popstate', onPopState);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('click', onClick);
    };
  }, [navigate]);

  return [route, navigate];
}
