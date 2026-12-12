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

/**
 * Styling for the SVG card the GitHub profile README embeds.
 *
 * Empty colours mean "use the card's built-in look", so clearing a field in the
 * admin page is the same as never setting it. `tagline` replaces the subtitle
 * line, and `radius` is the corner rounding in pixels.
 */
export interface ProfileCardSettings {
  accent: string;
  background: string;
  text: string;
  tagline: string;
  radius: number;
}

export interface SiteSettings {
  seo: { title: string; description: string };
  github: { username: string };
  lanyard: { userId: string };
  profileCard: ProfileCardSettings;
  social: Record<SocialKey, string>;
  updatedAt: string | null;
}

/** `#rrggbb`; the card and the admin colour inputs share this shape. */
export const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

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

const emptyProfileCard = (): ProfileCardSettings => ({
  accent: '',
  background: '',
  text: '',
  tagline: '',
  radius: 22,
});

const defaults = (): SiteSettings => ({
  seo: { title: '', description: '' },
  github: { username: '' },
  lanyard: { userId: '' },
  profileCard: emptyProfileCard(),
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
  return {
    ...defaults(),
    ...stored,
    profileCard: { ...emptyProfileCard(), ...stored.profileCard },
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
  const known = ['seo', 'github', 'lanyard', 'profileCard', 'social'];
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
      profileCard: { ...current.profileCard },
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

    const profileCard = input.profileCard;
    if (profileCard !== undefined) {
      if (
        !profileCard ||
        typeof profileCard !== 'object' ||
        Array.isArray(profileCard)
      ) {
        throw new HttpError(400, 'profileCard must be an object');
      }
      const card = profileCard as Record<string, unknown>;
      for (const field of ['accent', 'background', 'text'] as const) {
        if (card[field] === undefined) continue;
        const value = trim(
          card[field],
          7,
          `profileCard.${field}`,
        ).toLowerCase();
        if (value && !COLOR_PATTERN.test(value)) {
          throw new HttpError(
            400,
            `profileCard.${field} must be a colour like #4f7cff`,
          );
        }
        next.profileCard[field] = value;
      }
      if (card.tagline !== undefined) {
        next.profileCard.tagline = trim(
          card.tagline,
          90,
          'profileCard.tagline',
        );
      }
      if (card.radius !== undefined) {
        const radius = Number(card.radius);
        if (!Number.isFinite(radius) || radius < 0 || radius > 40) {
          throw new HttpError(
            400,
            'profileCard.radius must be a number from 0 to 40',
          );
        }
        next.profileCard.radius = Math.round(radius);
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
