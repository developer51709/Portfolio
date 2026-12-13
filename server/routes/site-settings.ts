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
    return json({
      seo: settings.seo,
      github: settings.github,
      lanyard: settings.lanyard,
      appearance: settings.appearance,
      social: settings.social,
      updatedAt: settings.updatedAt,
    });
  };
}
