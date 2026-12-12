/**
 * A card renderer turns query parameters into an SVG string.
 *
 * Cards are pure enough to call from a test or a script: they read their inputs
 * from the parameters they're given, never from `req`/`res`, and return the
 * markup plus the status and cache lifetime the HTTP layer should use.
 */
import type { SiteSettings } from '../settings.ts';

export interface CardRequest {
  /** Path parameters, e.g. `{ card: 'stats' }`. */
  params: Readonly<Record<string, string>>;
  /** Query string, e.g. `?username=octocat&hide=stars`. */
  query: URLSearchParams;
  /** Owner settings; the profile card reads its colours and text from here. */
  settings: SiteSettings;
}

export interface CardResult {
  svg: string;
  /** HTTP status; defaults to 200. */
  status?: number;
  /** `Cache-Control: max-age`; defaults to 900 seconds. */
  maxAgeSeconds?: number;
}

export type CardRenderer = (
  request: CardRequest,
) => CardResult | Promise<CardResult>;
