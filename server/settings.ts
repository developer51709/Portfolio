/**
 * The site settings the admin page edits at runtime.
 *
 * These override `gitprofile.config.ts` without a rebuild: the app fetches
 * `/api/site-settings` at boot and merges it over the compiled config. An empty
 * string means "not set", so clearing a field in the admin page falls back to
 * whatever the repository config says.
 */
import path from 'node:path';
import {
  PROJECT_ICONS,
  type BlockId,
  type ProjectChoice,
} from './cards/expressive/render.ts';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';

/** The README sections, in the order the profile shows them. */
export const README_BLOCKS: readonly BlockId[] = [
  'hero',
  'socials',
  'about',
  'stack',
  'projects',
  'stats',
  'streak',
  'wave',
  'buttons',
];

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

/** Material 3 colour schemes the README card can build from its seed. */
export const CARD_SCHEMES = [
  'tonalSpot',
  'vibrant',
  'expressive',
  'fidelity',
  'monochrome',
] as const;
export type CardScheme = (typeof CARD_SCHEMES)[number];

/** Material 3 shapes for the avatar and the decorations. */
export const CARD_SHAPES = [
  'cookie',
  'cookie12',
  'clover',
  'sunny',
  'flower',
  'pill',
  'soft',
  'gem',
] as const;
export type CardShape = (typeof CARD_SHAPES)[number];

/**
 * Styling for the SVG card the GitHub profile README embeds.
 *
 * Empty text means "use the card's built-in look", so clearing a field in the
 * admin page is the same as never setting it.
 */
export interface ProfileCardSettings {
  /** One colour; the Material 3 palette grows from it. */
  seed: string;
  scheme: CardScheme;
  avatarShape: CardShape;
  greeting: string;
  subtitle: string;
  chips: string[];
  /** Lines of the "About me" card. */
  about: string[];
  /** Chips of the "Tech stack" card. */
  stack: string[];
  /** README sections to show, in order. */
  blocks: BlockId[];
  /** One entry per project slot: repository, icon and shape. */
  projects: ProjectChoice[];
  motion: boolean;
  showStats: boolean;
  /** Theme the admin preview shows; the README picks both. */
  theme: 'light' | 'dark';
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
  seed: '',
  scheme: 'tonalSpot',
  avatarShape: 'cookie12',
  greeting: '',
  subtitle: '',
  chips: [],
  about: [],
  stack: [],
  blocks: [],
  projects: [],
  motion: true,
  showStats: true,
  theme: 'dark',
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
    profileCard: {
      ...emptyProfileCard(),
      ...stored.profileCard,
      chips: Array.isArray(stored.profileCard?.chips)
        ? stored.profileCard.chips
        : [],
      about: Array.isArray(stored.profileCard?.about)
        ? stored.profileCard.about
        : [],
      stack: Array.isArray(stored.profileCard?.stack)
        ? stored.profileCard.stack
        : [],
      blocks: Array.isArray(stored.profileCard?.blocks)
        ? stored.profileCard.blocks.filter((block) =>
            (README_BLOCKS as readonly string[]).includes(block),
          )
        : [],
      projects: Array.isArray(stored.profileCard?.projects)
        ? stored.profileCard.projects.slice(0, 4).map((entry) => ({
            repo: String(entry?.repo ?? ''),
            icon: String(entry?.icon ?? ''),
            shape: String(entry?.shape ?? '') as ProjectChoice['shape'],
          }))
        : [],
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
      if (card.seed !== undefined) {
        const seed = trim(card.seed, 7, 'profileCard.seed').toLowerCase();
        if (seed && !COLOR_PATTERN.test(seed)) {
          throw new HttpError(
            400,
            'profileCard.seed must be a colour like #ff5ca8',
          );
        }
        next.profileCard.seed = seed;
      }
      if (card.scheme !== undefined) {
        if (
          !(CARD_SCHEMES as readonly string[]).includes(String(card.scheme))
        ) {
          throw new HttpError(400, 'profileCard.scheme is not a known scheme');
        }
        next.profileCard.scheme = card.scheme as CardScheme;
      }
      if (card.avatarShape !== undefined) {
        if (
          !(CARD_SHAPES as readonly string[]).includes(String(card.avatarShape))
        ) {
          throw new HttpError(400, 'profileCard.avatarShape is not a shape');
        }
        next.profileCard.avatarShape = card.avatarShape as CardShape;
      }
      if (card.greeting !== undefined) {
        next.profileCard.greeting = trim(
          card.greeting,
          40,
          'profileCard.greeting',
        );
      }
      if (card.subtitle !== undefined) {
        next.profileCard.subtitle = trim(
          card.subtitle,
          140,
          'profileCard.subtitle',
        );
      }
      if (card.chips !== undefined) {
        if (!Array.isArray(card.chips)) {
          throw new HttpError(400, 'profileCard.chips must be a list');
        }
        if (card.chips.length > 3) {
          throw new HttpError(400, 'profileCard.chips takes at most 3 chips');
        }
        next.profileCard.chips = card.chips
          .map((value, index) => trim(value, 40, `profileCard.chips[${index}]`))
          .filter(Boolean);
      }
      for (const field of ['about', 'stack'] as const) {
        if (card[field] === undefined) continue;
        if (!Array.isArray(card[field])) {
          throw new HttpError(400, `profileCard.${field} must be a list`);
        }
        const list = card[field] as unknown[];
        if (list.length > (field === 'about' ? 5 : 10)) {
          throw new HttpError(
            400,
            `profileCard.${field} takes at most ${field === 'about' ? 5 : 10} items`,
          );
        }
        next.profileCard[field] = list
          .map((value, index) =>
            trim(value, 60, `profileCard.${field}[${index}]`),
          )
          .filter(Boolean);
      }
      if (card.blocks !== undefined) {
        if (!Array.isArray(card.blocks)) {
          throw new HttpError(400, 'profileCard.blocks must be a list');
        }
        const blocks = card.blocks.map((value) => String(value));
        for (const block of blocks) {
          if (!(README_BLOCKS as readonly string[]).includes(block)) {
            throw new HttpError(400, `Unknown README section: ${block}`);
          }
        }
        next.profileCard.blocks = blocks as BlockId[];
      }
      if (card.projects !== undefined) {
        if (!Array.isArray(card.projects)) {
          throw new HttpError(400, 'profileCard.projects must be a list');
        }
        if (card.projects.length > 4) {
          throw new HttpError(
            400,
            'profileCard.projects takes at most 4 cards',
          );
        }
        next.profileCard.projects = card.projects.map((entry, index) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new HttpError(
              400,
              `profileCard.projects[${index}] is not a card`,
            );
          }
          const item = entry as Record<string, unknown>;
          const repo = trim(
            item.repo,
            100,
            `profileCard.projects[${index}].repo`,
          );
          if (repo && !/^[A-Za-z0-9._-]+$/.test(repo)) {
            throw new HttpError(
              400,
              `profileCard.projects[${index}].repo is not a repository name`,
            );
          }
          const icon = trim(
            item.icon,
            60,
            `profileCard.projects[${index}].icon`,
          );
          if (icon && !PROJECT_ICONS.includes(icon)) {
            throw new HttpError(
              400,
              `profileCard.projects[${index}].icon is not a known icon`,
            );
          }
          const shape = trim(
            item.shape,
            20,
            `profileCard.projects[${index}].shape`,
          );
          if (shape && !(CARD_SHAPES as readonly string[]).includes(shape)) {
            throw new HttpError(
              400,
              `profileCard.projects[${index}].shape is not a shape`,
            );
          }
          return { repo, icon, shape: shape as CardShape };
        });
      }
      if (card.motion !== undefined) {
        if (typeof card.motion !== 'boolean') {
          throw new HttpError(400, 'profileCard.motion must be true or false');
        }
        next.profileCard.motion = card.motion;
      }
      if (card.showStats !== undefined) {
        if (typeof card.showStats !== 'boolean') {
          throw new HttpError(
            400,
            'profileCard.showStats must be true or false',
          );
        }
        next.profileCard.showStats = card.showStats;
      }
      if (card.theme !== undefined) {
        if (card.theme !== 'light' && card.theme !== 'dark') {
          throw new HttpError(400, 'profileCard.theme must be light or dark');
        }
        next.profileCard.theme = card.theme;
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
