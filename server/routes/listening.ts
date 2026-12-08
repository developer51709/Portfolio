/**
 * Which listening source the page shows.
 *
 * The mode lives in the site settings so it can be switched from `/admin`
 * without a restart; both implementations answer with the same payload shape,
 * so the page only has to read `source` to label itself.
 */
import type { Config } from '../config.ts';
import { readSettings } from '../settings.ts';
import { lastfmListening } from './lastfm-listening.ts';
import { spotifyListening } from './spotify-listening.ts';

export function listening(config: Config) {
  const spotify = spotifyListening(config);
  const lastfm = lastfmListening(config);

  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    return settings.listening.source === 'lastfm' ? lastfm() : spotify();
  };
}
