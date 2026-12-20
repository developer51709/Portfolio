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
  PICKER_ICONS,
  PROJECT_ICONS,
  type BlockId,
  type CardItem,
  type LinkButton,
  type LinkItem,
  type ProjectChoice,
  type StackGroup,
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

/** Fills for the link chips on the card under the hero. */
export const SOCIALS_FILLS = ['tonal', 'filled', 'outlined', 'brand'] as const;
export type CardFill = (typeof SOCIALS_FILLS)[number];

/** The site palette uses the same five schemes and two modes as the cards. */
export const APPEARANCE_MODES = ['dark', 'light'] as const;
export type AppearanceMode = (typeof APPEARANCE_MODES)[number];

export const APPEARANCE_RADII = ['soft', 'round', 'pill'] as const;
export type AppearanceRadius = (typeof APPEARANCE_RADII)[number];

/** Which profile fills the card at the top of the main page. */
export const HOME_PROFILES = ['discord', 'github'] as const;
export type HomeProfile = (typeof HOME_PROFILES)[number];

/**
 * Colours and corners of the site itself, built like the README card palette:
 * one seed, one Material 3 scheme, one light or dark mode.
 */
export interface AppearanceSettings {
  /** One colour; an empty seed keeps the site's blue. */
  seed: string;
  scheme: CardScheme;
  mode: AppearanceMode;
  radius: AppearanceRadius;
}

/** What one schedule row is: a weekly stream or a dated entry. */
export type ScheduleKind = 'weekly' | 'event' | 'holiday' | 'cancelled';

export const SCHEDULE_KINDS: readonly ScheduleKind[] = [
  'weekly',
  'event',
  'holiday',
  'cancelled',
];

/**
 * One row of the panel's schedule.
 *
 * `weekly` streams repeat on `weekday` (0 = Sunday). `event`, `holiday` and
 * `cancelled` rows are one date (`YYYY-MM-DD`); `cancelled` marks a day with
 * no stream, such as a holiday break.
 */
export interface ScheduleEntry {
  id: string;
  kind: ScheduleKind;
  title: string;
  /** 0 (Sunday) to 6 (Saturday); null for dated rows. */
  weekday: number | null;
  date: string;
  /** 24-hour `HH:MM`; empty means no fixed time. */
  time: string;
  note: string;
}

/**
 * The owner's Twitch channel, the donation goal an overlay shows and the
 * subathon clock it counts down.
 */
export interface TwitchSettings {
  /** Twitch login name, without the address. */
  channel: string;
  goal: {
    enabled: boolean;
    title: string;
    /** Dollars; 0 hides the bar. */
    target: number;
  };
  subathon: {
    enabled: boolean;
    /** ISO time the stream was meant to end; empty means not scheduled. */
    endsAt: string;
    /** Seconds added to the clock for every dollar donated. */
    bonusSecondsPerDollar: number;
  };
  /** Shared secret Twitch signs its EventSub webhooks with. */
  eventSubSecret: string;
  /** The stream screens the overlays draw. */
  screens: {
    starting: { title: string; message: string; startsAt: string };
    brb: { title: string; message: string };
  };
  /** The interactive panel extension below the stream. */
  extension: {
    /** The About tab: a short paragraph about the streamer. */
    about: string;
    /** Weekly streams, events, holidays and cancelled days. */
    schedule: ScheduleEntry[];
  };
}

/**
 * Styling for the SVG card the GitHub profile README embeds.
 *
 * Empty text means "use the card's built-in look", so clearing a field in the
 * admin page is the same as never setting it.
 */
export interface ProfileCardSettings {
  scheme: CardScheme;
  avatarShape: CardShape;
  greeting: string;
  /** Hero name override; empty uses the GitHub name. */
  heroName: string;
  subtitle: string;
  /** Type the subtitle out when motion is on. */
  typing: boolean;
  chips: CardItem[];
  /** Rows of the "About me" card. */
  about: CardItem[];
  /** Titles of the text cards; empty keeps the default wording. */
  aboutTitle: string;
  stackTitle: string;
  statsTitle: string;
  streakTitle: string;
  /** Labels of the stat tiles; empty keeps the default wording. */
  statsLabels: string[];
  showLanguages: boolean;
  /** Labels of the two streak tiles. */
  streakCurrent: string;
  streakLongest: string;
  /** The links card entries; empty falls back to the Socials page. */
  links: LinkItem[];
  /** The buttons card entries; empty falls back to the Socials website. */
  buttons: LinkButton[];
  /** Draw solid Material Symbols glyphs. */
  iconFill: boolean;
  /** The links card under the hero. */
  socialsVariant: 'icon' | 'chip';
  socialsFill: 'tonal' | 'filled' | 'outlined' | 'brand';
  socialsShape: CardShape;
  socialsCard: boolean;
  buttonsCard: boolean;
  /** Chips of the "Tech stack" card, and the titled groups it shows. */
  stack: string[];
  stackGroups: StackGroup[];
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
  twitch: TwitchSettings;
  profileCard: ProfileCardSettings;
  appearance: AppearanceSettings;
  home: { profile: HomeProfile };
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
  scheme: 'tonalSpot',
  avatarShape: 'cookie12',
  greeting: '',
  heroName: '',
  subtitle: '',
  typing: false,
  chips: [],
  about: [],
  stackGroups: [],
  aboutTitle: '',
  stackTitle: '',
  statsTitle: '',
  streakTitle: '',
  statsLabels: [],
  showLanguages: true,
  streakCurrent: '',
  streakLongest: '',
  links: [],
  buttons: [],
  iconFill: false,
  socialsVariant: 'chip',
  socialsFill: 'tonal',
  socialsShape: 'cookie12',
  socialsCard: true,
  buttonsCard: true,
  stack: [],
  blocks: [],
  projects: [],
  motion: true,
  showStats: true,
  theme: 'dark',
});

const emptyAppearance = (): AppearanceSettings => ({
  seed: '',
  scheme: 'tonalSpot',
  mode: 'dark',
  radius: 'round',
});

const emptyTwitch = (): TwitchSettings => ({
  channel: '',
  goal: { enabled: true, title: 'Stream goal', target: 250 },
  subathon: { enabled: false, endsAt: '', bonusSecondsPerDollar: 60 },
  eventSubSecret: '',
  screens: {
    starting: { title: 'Starting soon', message: '', startsAt: '' },
    brb: { title: 'Back in a moment', message: '' },
  },
  extension: { about: '', schedule: [] },
});

const defaults = (): SiteSettings => ({
  seo: { title: '', description: '' },
  github: { username: '' },
  lanyard: { userId: '' },
  twitch: emptyTwitch(),
  profileCard: emptyProfileCard(),
  appearance: emptyAppearance(),
  home: { profile: 'discord' },
  social: emptySocial(),
  updatedAt: null,
});

const stores = new Map<string, JsonStore<SiteSettings>>();

/** Plain strings and `{ icon, label }` entries are both accepted. */
function cardItems(value: unknown, max: number, field: string): CardItem[] {
  if (!Array.isArray(value)) {
    throw new HttpError(400, `${field} must be a list`);
  }
  if (value.length > max) {
    throw new HttpError(400, `${field} takes at most ${max} items`);
  }
  return value
    .map((entry, index): CardItem => {
      if (typeof entry === 'string') {
        return { icon: '', label: trim(entry, 60, `${field}[${index}]`) };
      }
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new HttpError(400, `${field}[${index}] is not an item`);
      }
      const item = entry as Record<string, unknown>;
      const icon = trim(item.icon, 60, `${field}[${index}].icon`);
      if (icon && !PICKER_ICONS.includes(icon)) {
        throw new HttpError(400, `${field}[${index}].icon is not a known icon`);
      }
      return { icon, label: trim(item.label, 60, `${field}[${index}].label`) };
    })
    .filter((item) => item.label);
}

function itemLabels(value: unknown, max: number, field: string): string[] {
  if (!Array.isArray(value)) {
    throw new HttpError(400, `${field} must be a list`);
  }
  if (value.length > max) {
    throw new HttpError(400, `${field} takes at most ${max} items`);
  }
  return value
    .map((entry, index) => trim(entry, 40, `${field}[${index}]`))
    .filter(Boolean);
}

/** Older settings stored plain strings; both shapes become a chip. */
function toItems(value: unknown): CardItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry): CardItem => {
      if (typeof entry === 'string') return { icon: '', label: entry };
      const item = entry as Partial<CardItem> | null;
      return {
        icon: String(item?.icon ?? ''),
        label: String(item?.label ?? ''),
      };
    })
    .filter((item) => item.label);
}

function toLinks(value: unknown): LinkItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 8)
    .map((entry): LinkItem => {
      const item = entry as Partial<LinkItem> | null;
      return {
        icon: String(item?.icon ?? ''),
        label: String(item?.label ?? ''),
        url: String(item?.url ?? ''),
      };
    })
    .filter((item) => item.label);
}

function toButtons(value: unknown): LinkButton[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 5)
    .map((entry): LinkButton => {
      const item = entry as Partial<LinkButton> | null;
      return {
        icon: String(item?.icon ?? ''),
        label: String(item?.label ?? ''),
        url: String(item?.url ?? ''),
        style: item?.style === 'tonal' ? 'tonal' : 'filled',
      };
    })
    .filter((item) => item.label);
}

function toGroups(value: unknown): StackGroup[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    const group = entry as Partial<StackGroup> | null;
    return {
      title: String(group?.title ?? ''),
      items: Array.isArray(group?.items)
        ? group.items.map((item) => String(item)).filter(Boolean)
        : [],
    };
  });
}

const WEEKDAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A real calendar date, not just the right shape. */
const isDate = (value: string): boolean => {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

/** `Friday` or `fri` to 0-6; anything else is null. */
const weekdayFromName = (name: string): number | null => {
  const text = name.trim().toLowerCase();
  if (!text) return null;
  const index = WEEKDAY_NAMES.findIndex(
    (day) => day === text || day.startsWith(text.slice(0, 3)),
  );
  return index >= 0 ? index : null;
};

/** `8pm`, `8:30 pm` and `20:00` all become `HH:MM`; unknown text is blank. */
const timeFromText = (text: string): string => {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  if (!match) return '';
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const suffix = match[3]?.toLowerCase();
  if (minute > 59) return '';
  if (suffix === 'pm' && hour < 12) hour += 12;
  if (suffix === 'am' && hour === 12) hour = 0;
  if (hour > 23) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

/** An old `Day | time | title` line becomes a weekly entry. */
function legacyScheduleLine(line: string, index: number): ScheduleEntry {
  const [day = '', time = '', ...rest] = line.split('|');
  return {
    id: `legacy-${index}`,
    kind: 'weekly',
    title: rest.join('|').trim(),
    weekday: weekdayFromName(day) ?? 5,
    date: '',
    time: timeFromText(time),
    note: '',
  };
}

/** Stored schedules may be old text lines or new entries; both load as entries. */
function toSchedule(value: unknown): ScheduleEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 40)
    .map((entry, index): ScheduleEntry => {
      if (typeof entry === 'string') return legacyScheduleLine(entry, index);
      const item = (entry ?? {}) as Partial<ScheduleEntry>;
      const kind = SCHEDULE_KINDS.includes(item.kind as ScheduleKind)
        ? (item.kind as ScheduleKind)
        : 'weekly';
      const weekday =
        kind === 'weekly' &&
        typeof item.weekday === 'number' &&
        Number.isInteger(item.weekday) &&
        item.weekday >= 0 &&
        item.weekday <= 6
          ? item.weekday
          : kind === 'weekly'
            ? 5
            : null;
      return {
        id: String(item.id ?? `entry-${index}`),
        kind,
        title: String(item.title ?? ''),
        weekday,
        date:
          kind !== 'weekly' &&
          typeof item.date === 'string' &&
          isDate(item.date)
            ? item.date
            : '',
        time: typeof item.time === 'string' ? item.time : '',
        note: String(item.note ?? ''),
      };
    })
    .filter((entry) => entry.title || entry.note || entry.date);
}

function storeFor(dataDir: string): JsonStore<SiteSettings> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore(path.join(dataDir, 'site-settings.json'), defaults());
    stores.set(dataDir, store);
  }
  return store;
}

/** Drop the old README seed; the cards now share the site appearance seed. */
function storedProfileCard(value: unknown): Partial<ProfileCardSettings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const card = { ...(value as Record<string, unknown>) };
  delete card.seed;
  return card as Partial<ProfileCardSettings>;
}

/**
 * Fill in every nested group the stored file may not have yet.
 *
 * The store merges only the top level, so an older file can hold a `twitch`
 * object without `screens` or `extension`. Readers and the update path both go
 * through this, so a missing group never throws.
 */
function normalize(stored: Partial<SiteSettings>): SiteSettings {
  return {
    ...defaults(),
    ...stored,
    profileCard: {
      ...emptyProfileCard(),
      ...storedProfileCard(stored.profileCard),
      chips: toItems(stored.profileCard?.chips),
      about: toItems(stored.profileCard?.about),
      links: toLinks(stored.profileCard?.links),
      buttons: toButtons(stored.profileCard?.buttons),
      stackGroups: toGroups(stored.profileCard?.stackGroups),
      stack: Array.isArray(stored.profileCard?.stack)
        ? stored.profileCard.stack
        : [],
      statsLabels: Array.isArray(stored.profileCard?.statsLabels)
        ? stored.profileCard.statsLabels.slice(0, 4)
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
    twitch: {
      ...emptyTwitch(),
      ...stored.twitch,
      goal: { ...emptyTwitch().goal, ...stored.twitch?.goal },
      subathon: { ...emptyTwitch().subathon, ...stored.twitch?.subathon },
      screens: {
        ...emptyTwitch().screens,
        ...stored.twitch?.screens,
        starting: {
          ...emptyTwitch().screens.starting,
          ...stored.twitch?.screens?.starting,
        },
        brb: {
          ...emptyTwitch().screens.brb,
          ...stored.twitch?.screens?.brb,
        },
      },
      extension: {
        about: stored.twitch?.extension?.about ?? '',
        schedule: toSchedule(stored.twitch?.extension?.schedule),
      },
    },
    appearance: { ...emptyAppearance(), ...stored.appearance },
    home: { profile: stored.home?.profile === 'github' ? 'github' : 'discord' },
    social: { ...emptySocial(), ...stored.social },
  };
}

export async function readSettings(dataDir: string): Promise<SiteSettings> {
  return normalize(await storeFor(dataDir).read());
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
  const known = [
    'seo',
    'github',
    'lanyard',
    'twitch',
    'profileCard',
    'appearance',
    'home',
    'social',
  ];
  for (const key of Object.keys(input)) {
    if (!known.includes(key))
      throw new HttpError(400, `Unknown setting: ${key}`);
  }

  return storeFor(dataDir).update((stored) => {
    // The file on disk may predate a settings group, so start from the same
    // filled-in shape the readers use.
    const current = normalize(stored);
    const next: SiteSettings = {
      ...current,
      seo: { ...current.seo },
      github: { ...current.github },
      lanyard: { ...current.lanyard },
      twitch: {
        ...current.twitch,
        goal: { ...current.twitch.goal },
        subathon: { ...current.twitch.subathon },
        screens: {
          ...current.twitch.screens,
          starting: { ...current.twitch.screens.starting },
          brb: { ...current.twitch.screens.brb },
        },
        extension: {
          ...current.twitch.extension,
          schedule: current.twitch.extension.schedule.map((entry) => ({
            ...entry,
          })),
        },
      },
      profileCard: { ...current.profileCard },
      appearance: { ...current.appearance },
      home: { ...current.home },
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

    const twitch = input.twitch;
    if (twitch !== undefined) {
      if (!twitch || typeof twitch !== 'object' || Array.isArray(twitch)) {
        throw new HttpError(400, 'twitch must be an object');
      }
      const stream = twitch as Record<string, unknown>;

      if (stream.channel !== undefined) {
        const channel = trim(stream.channel, 40, 'twitch.channel');
        if (channel && !/^[a-zA-Z0-9_]{1,40}$/.test(channel)) {
          throw new HttpError(400, 'twitch.channel is not a channel name');
        }
        next.twitch.channel = channel;
      }

      const goal = stream.goal;
      if (goal !== undefined) {
        if (!goal || typeof goal !== 'object' || Array.isArray(goal)) {
          throw new HttpError(400, 'twitch.goal must be an object');
        }
        const amount = goal as Record<string, unknown>;
        if (amount.enabled !== undefined) {
          if (typeof amount.enabled !== 'boolean') {
            throw new HttpError(
              400,
              'twitch.goal.enabled must be true or false',
            );
          }
          next.twitch.goal.enabled = amount.enabled;
        }
        if (amount.title !== undefined) {
          next.twitch.goal.title = trim(amount.title, 60, 'twitch.goal.title');
        }
        if (amount.target !== undefined) {
          const target = Number(amount.target);
          if (!Number.isFinite(target) || target < 0 || target > 1_000_000) {
            throw new HttpError(400, 'twitch.goal.target is not an amount');
          }
          next.twitch.goal.target = Math.round(target * 100) / 100;
        }
      }

      const subathon = stream.subathon;
      if (subathon !== undefined) {
        if (
          !subathon ||
          typeof subathon !== 'object' ||
          Array.isArray(subathon)
        ) {
          throw new HttpError(400, 'twitch.subathon must be an object');
        }
        const clock = subathon as Record<string, unknown>;
        if (clock.enabled !== undefined) {
          if (typeof clock.enabled !== 'boolean') {
            throw new HttpError(
              400,
              'twitch.subathon.enabled must be true or false',
            );
          }
          next.twitch.subathon.enabled = clock.enabled;
        }
        if (clock.endsAt !== undefined) {
          const endsAt = trim(clock.endsAt, 40, 'twitch.subathon.endsAt');
          if (endsAt && Number.isNaN(new Date(endsAt).getTime())) {
            throw new HttpError(
              400,
              'twitch.subathon.endsAt must be a date and time',
            );
          }
          next.twitch.subathon.endsAt = endsAt
            ? new Date(endsAt).toISOString()
            : '';
        }
        if (clock.bonusSecondsPerDollar !== undefined) {
          const bonus = Number(clock.bonusSecondsPerDollar);
          if (!Number.isFinite(bonus) || bonus < 0 || bonus > 86_400) {
            throw new HttpError(
              400,
              'twitch.subathon.bonusSecondsPerDollar is not a number of seconds',
            );
          }
          next.twitch.subathon.bonusSecondsPerDollar = Math.round(bonus);
        }
      }

      if (stream.eventSubSecret !== undefined) {
        next.twitch.eventSubSecret = trim(
          stream.eventSubSecret,
          200,
          'twitch.eventSubSecret',
        );
      }

      const screens = stream.screens;
      if (screens !== undefined) {
        if (!screens || typeof screens !== 'object' || Array.isArray(screens)) {
          throw new HttpError(400, 'twitch.screens must be an object');
        }
        const board = screens as Record<string, unknown>;
        for (const key of ['starting', 'brb'] as const) {
          const screen = board[key];
          if (screen === undefined) continue;
          if (!screen || typeof screen !== 'object' || Array.isArray(screen)) {
            throw new HttpError(400, `twitch.screens.${key} must be an object`);
          }
          const fields = screen as Record<string, unknown>;
          if (fields.title !== undefined) {
            next.twitch.screens[key].title = trim(
              fields.title,
              60,
              `twitch.screens.${key}.title`,
            );
          }
          if (fields.message !== undefined) {
            next.twitch.screens[key].message = trim(
              fields.message,
              140,
              `twitch.screens.${key}.message`,
            );
          }
          if (key === 'starting' && fields.startsAt !== undefined) {
            const startsAt = trim(
              fields.startsAt,
              40,
              'twitch.screens.starting.startsAt',
            );
            if (startsAt && Number.isNaN(new Date(startsAt).getTime())) {
              throw new HttpError(
                400,
                'twitch.screens.starting.startsAt must be a date and time',
              );
            }
            next.twitch.screens.starting.startsAt = startsAt
              ? new Date(startsAt).toISOString()
              : '';
          }
        }
      }

      const extension = stream.extension;
      if (extension !== undefined) {
        if (
          !extension ||
          typeof extension !== 'object' ||
          Array.isArray(extension)
        ) {
          throw new HttpError(400, 'twitch.extension must be an object');
        }
        const fields = extension as Record<string, unknown>;
        if (fields.about !== undefined) {
          next.twitch.extension.about = trim(
            fields.about,
            1000,
            'twitch.extension.about',
          );
        }
        if (fields.schedule !== undefined) {
          if (!Array.isArray(fields.schedule)) {
            throw new HttpError(
              400,
              'twitch.extension.schedule must be a list',
            );
          }
          if (fields.schedule.length > 40) {
            throw new HttpError(
              400,
              'twitch.extension.schedule takes at most 40 entries',
            );
          }
          next.twitch.extension.schedule = fields.schedule.map(
            (entry, index): ScheduleEntry => {
              const name = `twitch.extension.schedule[${index}]`;
              if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                throw new HttpError(400, `${name} must be an object`);
              }
              const row = entry as Record<string, unknown>;
              const kind = row.kind === undefined ? 'weekly' : row.kind;
              if (!SCHEDULE_KINDS.includes(kind as ScheduleKind)) {
                throw new HttpError(
                  400,
                  `${name}.kind must be weekly, event, holiday or cancelled`,
                );
              }
              const type = kind as ScheduleKind;
              const id =
                trim(row.id ?? '', 40, `${name}.id`) || `entry-${index}`;
              const title = trim(row.title ?? '', 80, `${name}.title`);
              const note = trim(row.note ?? '', 160, `${name}.note`);
              if (type !== 'cancelled' && !title) {
                throw new HttpError(400, `${name}.title is required`);
              }

              let weekday: number | null = null;
              let date = '';
              if (type === 'weekly') {
                const day = row.weekday;
                if (
                  typeof day !== 'number' ||
                  !Number.isInteger(day) ||
                  day < 0 ||
                  day > 6
                ) {
                  throw new HttpError(
                    400,
                    `${name}.weekday must be 0 (Sunday) to 6 (Saturday)`,
                  );
                }
                weekday = day;
              } else {
                date = trim(row.date ?? '', 10, `${name}.date`);
                if (!isDate(date)) {
                  throw new HttpError(
                    400,
                    `${name}.date must be a date like 2026-12-24`,
                  );
                }
              }

              const time = trim(row.time ?? '', 5, `${name}.time`);
              if (time && !TIME_PATTERN.test(time)) {
                throw new HttpError(
                  400,
                  `${name}.time must be a 24-hour time like 20:00`,
                );
              }

              return { id, kind: type, title, weekday, date, time, note };
            },
          );
        }
      }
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
      if (card.heroName !== undefined) {
        next.profileCard.heroName = trim(
          card.heroName,
          32,
          'profileCard.heroName',
        );
      }
      for (const field of [
        'aboutTitle',
        'stackTitle',
        'statsTitle',
        'streakTitle',
      ] as const) {
        if (card[field] !== undefined) {
          next.profileCard[field] = trim(
            card[field],
            40,
            `profileCard.${field}`,
          );
        }
      }
      for (const field of ['streakCurrent', 'streakLongest'] as const) {
        if (card[field] !== undefined) {
          next.profileCard[field] = trim(
            card[field],
            24,
            `profileCard.${field}`,
          );
        }
      }
      if (card.statsLabels !== undefined) {
        if (!Array.isArray(card.statsLabels)) {
          throw new HttpError(400, 'profileCard.statsLabels must be a list');
        }
        if (card.statsLabels.length > 4) {
          throw new HttpError(
            400,
            'profileCard.statsLabels takes at most 4 labels',
          );
        }
        next.profileCard.statsLabels = card.statsLabels
          .map((value, index) =>
            trim(value, 24, `profileCard.statsLabels[${index}]`),
          )
          .filter(Boolean);
      }
      for (const field of [
        'typing',
        'iconFill',
        'showLanguages',
        'socialsCard',
        'buttonsCard',
      ] as const) {
        if (card[field] === undefined) continue;
        if (typeof card[field] !== 'boolean') {
          throw new HttpError(
            400,
            `profileCard.${field} must be true or false`,
          );
        }
        next.profileCard[field] = card[field] as boolean;
      }
      if (card.socialsVariant !== undefined) {
        if (card.socialsVariant !== 'icon' && card.socialsVariant !== 'chip') {
          throw new HttpError(
            400,
            'profileCard.socialsVariant must be icon or chip',
          );
        }
        next.profileCard.socialsVariant = card.socialsVariant;
      }
      if (card.socialsFill !== undefined) {
        if (!SOCIALS_FILLS.includes(card.socialsFill as never)) {
          throw new HttpError(400, 'profileCard.socialsFill is not a fill');
        }
        next.profileCard.socialsFill = card.socialsFill as CardFill;
      }
      if (card.socialsShape !== undefined) {
        if (
          !(CARD_SHAPES as readonly string[]).includes(
            String(card.socialsShape),
          )
        ) {
          throw new HttpError(400, 'profileCard.socialsShape is not a shape');
        }
        next.profileCard.socialsShape = card.socialsShape as CardShape;
      }
      if (card.chips !== undefined) {
        next.profileCard.chips = cardItems(card.chips, 3, 'profileCard.chips');
      }
      if (card.about !== undefined) {
        next.profileCard.about = cardItems(card.about, 8, 'profileCard.about');
      }
      if (card.links !== undefined) {
        if (!Array.isArray(card.links)) {
          throw new HttpError(400, 'profileCard.links must be a list');
        }
        if (card.links.length > 8) {
          throw new HttpError(400, 'profileCard.links takes at most 8 links');
        }
        next.profileCard.links = card.links
          .map((entry, index): LinkItem => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
              throw new HttpError(
                400,
                `profileCard.links[${index}] is not a link`,
              );
            }
            const link = entry as Record<string, unknown>;
            const icon = trim(
              link.icon,
              60,
              `profileCard.links[${index}].icon`,
            );
            if (icon && !PICKER_ICONS.includes(icon)) {
              throw new HttpError(
                400,
                `profileCard.links[${index}].icon is not a known icon`,
              );
            }
            const label = trim(
              link.label,
              40,
              `profileCard.links[${index}].label`,
            );
            const url = trim(link.url, 200, `profileCard.links[${index}].url`);
            if (/^(javascript|data|vbscript):/i.test(url)) {
              throw new HttpError(
                400,
                `profileCard.links[${index}].url is not a web address`,
              );
            }
            return { icon, label, url };
          })
          .filter((link) => link.label);
      }
      if (card.buttons !== undefined) {
        if (!Array.isArray(card.buttons)) {
          throw new HttpError(400, 'profileCard.buttons must be a list');
        }
        if (card.buttons.length > 4) {
          throw new HttpError(
            400,
            'profileCard.buttons takes at most 4 buttons',
          );
        }
        next.profileCard.buttons = card.buttons
          .map((entry, index): LinkButton => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
              throw new HttpError(
                400,
                `profileCard.buttons[${index}] is not a button`,
              );
            }
            const button = entry as Record<string, unknown>;
            const icon = trim(
              button.icon,
              60,
              `profileCard.buttons[${index}].icon`,
            );
            if (icon && !PICKER_ICONS.includes(icon)) {
              throw new HttpError(
                400,
                `profileCard.buttons[${index}].icon is not a known icon`,
              );
            }
            const label = trim(
              button.label,
              40,
              `profileCard.buttons[${index}].label`,
            );
            const url = trim(
              button.url,
              200,
              `profileCard.buttons[${index}].url`,
            );
            if (/^(javascript|data|vbscript):/i.test(url)) {
              throw new HttpError(
                400,
                `profileCard.buttons[${index}].url is not a web address`,
              );
            }
            const style = button.style === undefined ? 'filled' : button.style;
            if (style !== 'filled' && style !== 'tonal') {
              throw new HttpError(
                400,
                `profileCard.buttons[${index}].style must be filled or tonal`,
              );
            }
            return { icon, label, url, style };
          })
          .filter((button) => button.label);
      }
      if (card.stack !== undefined) {
        next.profileCard.stack = itemLabels(
          card.stack,
          14,
          'profileCard.stack',
        );
      }
      if (card.stackGroups !== undefined) {
        if (!Array.isArray(card.stackGroups)) {
          throw new HttpError(400, 'profileCard.stackGroups must be a list');
        }
        if (card.stackGroups.length > 5) {
          throw new HttpError(
            400,
            'profileCard.stackGroups takes at most 5 groups',
          );
        }
        next.profileCard.stackGroups = card.stackGroups.map((entry, index) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new HttpError(
              400,
              `profileCard.stackGroups[${index}] is not a group`,
            );
          }
          const group = entry as Record<string, unknown>;
          return {
            title: trim(
              group.title,
              24,
              `profileCard.stackGroups[${index}].title`,
            ),
            items: itemLabels(
              group.items ?? [],
              14,
              `profileCard.stackGroups[${index}].items`,
            ),
          };
        });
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

    const appearance = input.appearance;
    if (appearance !== undefined) {
      if (
        !appearance ||
        typeof appearance !== 'object' ||
        Array.isArray(appearance)
      ) {
        throw new HttpError(400, 'appearance must be an object');
      }
      const look = appearance as Record<string, unknown>;
      if (look.seed !== undefined) {
        const seed = trim(look.seed, 7, 'appearance.seed').toLowerCase();
        if (seed && !COLOR_PATTERN.test(seed)) {
          throw new HttpError(
            400,
            'appearance.seed must be a colour like #4f7cff',
          );
        }
        next.appearance.seed = seed;
      }
      if (look.scheme !== undefined) {
        if (
          !(CARD_SCHEMES as readonly string[]).includes(String(look.scheme))
        ) {
          throw new HttpError(400, 'appearance.scheme is not a known scheme');
        }
        next.appearance.scheme = look.scheme as CardScheme;
      }
      if (look.mode !== undefined) {
        if (
          !(APPEARANCE_MODES as readonly string[]).includes(String(look.mode))
        ) {
          throw new HttpError(400, 'appearance.mode must be dark or light');
        }
        next.appearance.mode = look.mode as AppearanceMode;
      }
      if (look.radius !== undefined) {
        if (
          !(APPEARANCE_RADII as readonly string[]).includes(String(look.radius))
        ) {
          throw new HttpError(400, 'appearance.radius is not a known shape');
        }
        next.appearance.radius = look.radius as AppearanceRadius;
      }
    }

    const home = input.home;
    if (home !== undefined) {
      if (!home || typeof home !== 'object' || Array.isArray(home)) {
        throw new HttpError(400, 'home must be an object');
      }
      const profile = (home as Record<string, unknown>).profile;
      if (profile !== undefined) {
        if (!HOME_PROFILES.includes(profile as HomeProfile)) {
          throw new HttpError(400, 'home.profile must be discord or github');
        }
        next.home.profile = profile as HomeProfile;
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
