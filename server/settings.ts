/**
 * The site settings the admin page edits at runtime.
 *
 * These override `gitprofile.config.ts` without a rebuild: the app fetches
 * `/api/site-settings` at boot and merges it over the compiled config. An empty
 * string means "not set", so clearing a field in the admin page falls back to
 * whatever the repository config says.
 */
import path from 'node:path';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';

export const SOCIAL_KEYS = [
  'linkedin',
  'x',
  'mastodon',
  'facebook',
  'instagram',
  'reddit',
  'threads',
  'youtube',
  'udemy',
  'dribbble',
  'behance',
  'medium',
  'dev',
  'stackoverflow',
  'website',
  'telegram',
  'phone',
  'email',
  'discord',
  'tiktok',
  'twitch',
  'snapchat',
  'pinterest',
  'bluesky',
  'patreon',
  'spotify',
  'soundcloud',
] as const;

export type SocialKey = (typeof SOCIAL_KEYS)[number];

export type ListeningSource = 'spotify' | 'listenbrainz' | 'statsfm';

export interface SiteSettings {
  seo: { title: string; description: string };
  github: { username: string };
  lanyard: { userId: string };
  /**
   * Which source `/listening` shows. `listenbrainzUsername` is the scrobbling
   * account (its optional token stays in the environment, never here) and
   * `statsfmUsername` the public stats.fm profile, which needs no key.
   */
  listening: {
    source: ListeningSource;
    listenbrainzUsername: string;
    statsfmUsername: string;
  };
  social: Record<SocialKey, string>;
  updatedAt: string | null;
}

const trim = (value: unknown, max: number, field: string): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field} must be a string`);
  }
  const result = value.trim();
  if (result.length > max) {
    throw new HttpError(400, `${field} is longer than ${max} characters`);
  }
  return result;
};

const emptySocial = (): Record<SocialKey, string> =>
  Object.fromEntries(SOCIAL_KEYS.map((key) => [key, ''])) as Record<
    SocialKey,
    string
  >;

const defaults = (): SiteSettings => ({
  seo: { title: '', description: '' },
  github: { username: '' },
  lanyard: { userId: '' },
  listening: {
    source: 'spotify',
    listenbrainzUsername: '',
    statsfmUsername: '',
  },
  social: emptySocial(),
  updatedAt: null,
});

const stores = new Map<string, JsonStore<SiteSettings>>();

function storeFor(dataDir: string): JsonStore<SiteSettings> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore(path.join(dataDir, 'site-settings.json'), defaults());
    stores.set(dataDir, store);
  }
  return store;
}

export async function readSettings(dataDir: string): Promise<SiteSettings> {
  const stored = await storeFor(dataDir).read();
  // Settings written before the Last.fm source was replaced keep working:
  // `lastfm` is read as ListenBrainz rather than silently falling back to
  // Spotify, though its username is not carried over (the accounts differ).
  const legacy = (stored.listening ?? {}) as Record<string, unknown>;
  const source =
    legacy.source === 'statsfm'
      ? 'statsfm'
      : legacy.source === 'listenbrainz' || legacy.source === 'lastfm'
        ? 'listenbrainz'
        : 'spotify';

  return {
    ...defaults(),
    ...stored,
    listening: {
      source,
      listenbrainzUsername: String(legacy.listenbrainzUsername ?? ''),
      statsfmUsername: String(legacy.statsfmUsername ?? ''),
    },
    social: { ...emptySocial(), ...stored.social },
  };
}

/**
 * Apply a partial update from the admin page.
 *
 * Only known fields are accepted — anything else is a 400 rather than being
 * written to disk — and each value is length-limited so a typo in one field
 * cannot fill the disk or break the rendered page.
 */
export async function updateSettings(
  dataDir: string,
  patch: unknown,
): Promise<SiteSettings> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new HttpError(400, 'A settings object is required');
  }
  const input = patch as Record<string, unknown>;
  const known = ['seo', 'github', 'lanyard', 'listening', 'social'];
  for (const key of Object.keys(input)) {
    if (!known.includes(key))
      throw new HttpError(400, `Unknown setting: ${key}`);
  }

  return storeFor(dataDir).update((current) => {
    const next: SiteSettings = {
      ...current,
      seo: { ...current.seo },
      github: { ...current.github },
      lanyard: { ...current.lanyard },
      listening: { ...current.listening },
      social: { ...current.social },
      updatedAt: new Date().toISOString(),
    };

    const seo = input.seo;
    if (seo !== undefined) {
      if (!seo || typeof seo !== 'object') {
        throw new HttpError(400, 'seo must be an object');
      }
      const { title, description } = seo as Record<string, unknown>;
      if (title !== undefined) next.seo.title = trim(title, 120, 'seo.title');
      if (description !== undefined) {
        next.seo.description = trim(description, 300, 'seo.description');
      }
    }

    const github = input.github;
    if (github !== undefined) {
      const username = (github as Record<string, unknown>)?.username;
      const value = trim(username, 100, 'github.username');
      if (value && !/^[a-zA-Z0-9-]+$/.test(value)) {
        throw new HttpError(400, 'github.username is not a valid username');
      }
      next.github.username = value;
    }

    const lanyard = input.lanyard;
    if (lanyard !== undefined) {
      const userId = (lanyard as Record<string, unknown>)?.userId;
      const value = trim(userId, 32, 'lanyard.userId');
      if (value && !/^\d{5,32}$/.test(value)) {
        throw new HttpError(400, 'lanyard.userId must be a Discord snowflake');
      }
      next.lanyard.userId = value;
    }

    const listening = input.listening;
    if (listening !== undefined) {
      if (!listening || typeof listening !== 'object') {
        throw new HttpError(400, 'listening must be an object');
      }
      const fields = listening as Record<string, unknown>;
      const source = fields.source;
      if (source !== undefined) {
        // `lastfm` is the pre-ListenBrainz value: a cached console bundle may
        // still send it, so it is accepted and stored as its replacement.
        if (
          source !== 'spotify' &&
          source !== 'listenbrainz' &&
          source !== 'statsfm'
        ) {
          throw new HttpError(
            400,
            'listening.source must be spotify, listenbrainz or statsfm',
          );
        }
        next.listening.source = source;
      }
      const username = fields.listenbrainzUsername;
      if (username !== undefined) {
        const value = trim(username, 64, 'listening.listenbrainzUsername');
        if (value && !/^[A-Za-z0-9_.-]+$/.test(value)) {
          throw new HttpError(
            400,
            'listening.listenbrainzUsername is not a valid ListenBrainz username',
          );
        }
        next.listening.listenbrainzUsername = value;
      }
      const statsfm = fields.statsfmUsername;
      if (statsfm !== undefined) {
        const value = trim(statsfm, 64, 'listening.statsfmUsername');
        if (value && !/^[A-Za-z0-9_.-]+$/.test(value)) {
          throw new HttpError(
            400,
            'listening.statsfmUsername is not a valid stats.fm username',
          );
        }
        next.listening.statsfmUsername = value;
      }
    }

    const social = input.social;
    if (social !== undefined) {
      if (!social || typeof social !== 'object' || Array.isArray(social)) {
        throw new HttpError(400, 'social must be an object');
      }
      for (const [key, value] of Object.entries(
        social as Record<string, unknown>,
      )) {
        if (!(SOCIAL_KEYS as readonly string[]).includes(key)) {
          throw new HttpError(400, `Unknown social field: ${key}`);
        }
        next.social[key as SocialKey] = trim(value, 200, `social.${key}`);
      }
    }

    return next;
  });
}
