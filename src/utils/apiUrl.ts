/**
 * Resolves a site API path (`/api/...`) against the optional external backend.
 *
 * The backend is the Ubuntu VM behind a Cloudflare Tunnel (see backend/); it
 * caches the same routes on disk. `VITE_BACKEND_URL` is read at build time, so
 * an unset or empty value leaves every request on this origin exactly as before.
 */
const backendUrl = (import.meta.env.VITE_BACKEND_URL ?? '')
  .trim()
  .replace(/\/+$/, '');

export const apiUrl = (path: string): string =>
  `${backendUrl}${path.startsWith('/') ? path : `/${path}`}`;

/** True when data requests are routed through the external backend. */
export const hasExternalBackend = backendUrl.length > 0;
