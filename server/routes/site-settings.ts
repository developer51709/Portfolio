/**
 * The public half of the settings: what the app needs at boot.
 *
 * Cacheable and secret-free — the admin page reads the rest from
 * `/api/admin/settings` behind the session.
 */
import type { Config } from '../config.ts';
import { json } from '../http/response.ts';
import { readSettings } from '../settings.ts';

export function siteSettings(config: Config) {
  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    return json(
      {
        seo: settings.seo,
        github: settings.github,
        lanyard: settings.lanyard,
        appearance: settings.appearance,
        home: settings.home,
        social: settings.social,
        updatedAt: settings.updatedAt,
      },
      {
        // A saved palette must show on the very next page load. A cached copy
        // (in the browser or on disk) would paint the old colours instead.
        headers: { 'cache-control': 'no-store' },
      },
    );
  };
}
