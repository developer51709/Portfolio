/**
 * Contracts for the admin console (`/admin`).
 *
 * These mirror `server/routes/admin.ts`: the server owns validation, sessions and
 * every secret, so the client only ever sees its own account, the editable
 * settings and whether each integration is configured.
 */

export interface AdminUser {
  id: string;
  username: string;
  avatar: string | null;
}

export interface AdminSession {
  authenticated: boolean;
  user: AdminUser | null;
  configured: {
    discord: boolean;
    adminId: boolean;
  };
}

/** The README sections, in the order the profile shows them. */
export type ReadmeBlock =
  | 'hero'
  | 'socials'
  | 'about'
  | 'stack'
  | 'projects'
  | 'stats'
  | 'streak'
  | 'wave'
  | 'buttons';

/** What the save did to the profile repository. */
export interface ReadmePublish {
  updated: boolean;
  repo: string | null;
  url?: string;
  error?: string;
}

/** A chip or row: an icon and its label. */
export interface ReadmeCardItem {
  icon: string;
  label: string;
}

/** One manual link on the links card. */
export interface ReadmeLinkItem {
  icon: string;
  label: string;
  url: string;
}

/** One manual button on the buttons card. */
export interface ReadmeButtonItem {
  icon: string;
  label: string;
  url: string;
  style: 'filled' | 'tonal';
}

/** One stack group: a small title above its chips. */
export interface ReadmeStackGroup {
  title: string;
  items: string[];
}

/** One project slot: which repository, which icon, which shape behind it. */
export interface ReadmeProjectSettings {
  repo: string;
  icon: string;
  shape: string;
}

/** Styling for the SVG card the GitHub profile README embeds. */
export interface ProfileCardSettings {
  scheme: 'tonalSpot' | 'vibrant' | 'expressive' | 'fidelity' | 'monochrome';
  avatarShape:
    | 'cookie'
    | 'cookie12'
    | 'clover'
    | 'sunny'
    | 'flower'
    | 'pill'
    | 'soft'
    | 'gem';
  greeting: string;
  heroName: string;
  subtitle: string;
  typing: boolean;
  chips: ReadmeCardItem[];
  about: ReadmeCardItem[];
  stackGroups: ReadmeStackGroup[];
  links: ReadmeLinkItem[];
  buttons: ReadmeButtonItem[];
  iconFill: boolean;
  aboutTitle: string;
  stackTitle: string;
  statsTitle: string;
  streakTitle: string;
  statsLabels: string[];
  showLanguages: boolean;
  streakCurrent: string;
  streakLongest: string;
  socialsVariant: 'icon' | 'chip';
  socialsFill: 'tonal' | 'filled' | 'outlined' | 'brand';
  socialsShape:
    | 'cookie'
    | 'cookie12'
    | 'clover'
    | 'sunny'
    | 'flower'
    | 'pill'
    | 'soft'
    | 'gem';
  socialsCard: boolean;
  buttonsCard: boolean;
  stack: string[];
  blocks: ReadmeBlock[];
  projects: ReadmeProjectSettings[];
  motion: boolean;
  showStats: boolean;
  theme: 'light' | 'dark';
}

/** The five Material 3 schemes the README cards use. */
export type AppearanceScheme =
  'tonalSpot' | 'vibrant' | 'expressive' | 'fidelity' | 'monochrome';

/** Corner styles for the site; the README cards call these shapes. */
export type AppearanceRadius = 'soft' | 'round' | 'pill';

/** Which profile fills the card at the top of the main page. */
export type HomeProfile = 'discord' | 'github';

/**
 * The site's own palette, built the same way as the README card palette: one
 * seed colour, one Material 3 scheme, one light or dark mode.
 */
export interface AppearanceSettings {
  /** One colour; an empty seed keeps the site's blue. */
  seed: string;
  scheme: AppearanceScheme;
  mode: 'dark' | 'light';
  radius: AppearanceRadius;
}

/** What one schedule row is: a weekly stream or a dated entry. */
export type ScheduleKind = 'weekly' | 'event' | 'holiday' | 'cancelled';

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
    /** Dollars. */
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
  screens: {
    starting: { title: string; message: string; startsAt: string };
    brb: { title: string; message: string };
  };
  extension: {
    about: string;
    /** Weekly streams, events, holidays and cancelled days. */
    schedule: ScheduleEntry[];
  };
}

export interface SiteSettings {
  seo: { title: string; description: string };
  github: { username: string };
  lanyard: { userId: string };
  twitch: TwitchSettings;
  profileCard: ProfileCardSettings;
  /** Colours and corners of the site itself. */
  appearance: AppearanceSettings;
  home: { profile: HomeProfile };
  social: Record<string, string>;
  updatedAt: string | null;
}

export interface AdminIntegrations {
  lanyard: {
    keyConfigured: boolean;
    userId: string;
  };
}

export interface AdminSettingsResponse {
  settings: SiteSettings;
  integrations: AdminIntegrations;
  /** Public base for invoice links, when the owner configured a subdomain. */
  invoiceOrigin: string | null;
}

export interface LanyardKey {
  key: string;
  value: string;
}

export interface LanyardListResponse {
  userId: string;
  keys: LanyardKey[];
}
