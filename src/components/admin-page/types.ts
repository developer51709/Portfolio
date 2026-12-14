import type {
  AdminSettingsResponse,
  AppearanceRadius,
  AppearanceScheme,
  ReadmeBlock,
  ReadmeButtonItem,
  ReadmeCardItem,
  ReadmeLinkItem,
  ReadmeProjectSettings,
  SiteSettings,
} from '../../interfaces/admin';

/** Everything the console can edit, held once so edits survive page switches. */
export interface FormState {
  title: string;
  description: string;
  username: string;
  userId: string;
  /** The Twitch stream: channel, goal and subathon clock. */
  twitchChannel: string;
  twitchGoalEnabled: boolean;
  twitchGoalTitle: string;
  /** Kept as text so the field can be cleared while typing. */
  twitchGoalTarget: string;
  twitchSubathonEnabled: boolean;
  /** `datetime-local` value, empty when no end is set. */
  twitchSubathonEndsAt: string;
  twitchBonusSeconds: string;
  twitchEventSubSecret: string;
  twitchStartingTitle: string;
  twitchStartingMessage: string;
  twitchStartingAt: string;
  twitchBrbTitle: string;
  twitchBrbMessage: string;
  /** The About tab of the panel extension. */
  twitchExtensionAbout: string;
  /** One stream per line: `Day | time | title`. */
  twitchExtensionSchedule: string;
  seed: string;
  scheme: SiteSettings['profileCard']['scheme'];
  avatarShape: SiteSettings['profileCard']['avatarShape'];
  greeting: string;
  heroName: string;
  subtitle: string;
  typing: boolean;
  /** Hero chips and About rows, each with its own icon. */
  chips: ReadmeCardItem[];
  about: ReadmeCardItem[];
  /** Stack groups, one row per technology. */
  stackGroups: Array<{ title: string; items: string[] }>;
  /** The links card entries, set here instead of on the Socials page. */
  links: ReadmeLinkItem[];
  /** The buttons card entries; empty falls back to the Socials website. */
  buttons: ReadmeButtonItem[];
  iconFill: boolean;
  aboutTitle: string;
  stackTitle: string;
  statsTitle: string;
  streakTitle: string;
  statsStars: string;
  statsContributions: string;
  statsRepos: string;
  statsFollowers: string;
  showLanguages: boolean;
  streakCurrent: string;
  streakLongest: string;
  socialsVariant: 'icon' | 'chip';
  socialsFill: 'tonal' | 'filled' | 'outlined' | 'brand';
  socialsShape: string;
  socialsCard: boolean;
  buttonsCard: boolean;
  stack: string;
  blocks: ReadmeBlock[];
  /** Always four slots; empty fields keep the card's default. */
  projects: ReadmeProjectSettings[];
  motion: boolean;
  showStats: boolean;
  theme: 'light' | 'dark';
  /** The site's own palette, kept apart from the README card theme. */
  appearanceSeed: string;
  appearanceScheme: AppearanceScheme;
  appearanceMode: 'light' | 'dark';
  appearanceRadius: AppearanceRadius;
  social: Record<string, string>;
}

/** The slices a page may send; the server validates and merges them. */
export type SettingsPatch = Partial<
  Pick<
    SiteSettings,
    | 'seo'
    | 'github'
    | 'lanyard'
    | 'twitch'
    | 'profileCard'
    | 'appearance'
    | 'social'
  >
>;

export interface AdminPageProps {
  form: FormState;
  /** Patch the in-memory form without saving. */
  set: (patch: Partial<FormState>) => void;
  save: (patch: SettingsPatch) => Promise<void>;
  saving: boolean;
  savedAt: string | null;
  settings: AdminSettingsResponse;
  /** Return true when the error was a session expiry the shell already handled. */
  onExpired: (error: unknown) => boolean;
}
