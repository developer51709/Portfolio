import type {
  AdminSettingsResponse,
  ReadmeBlock,
  ReadmeProjectSettings,
  SiteSettings,
} from '../../interfaces/admin';

/** Everything the console can edit, held once so edits survive page switches. */
export interface FormState {
  title: string;
  description: string;
  username: string;
  userId: string;
  seed: string;
  scheme: SiteSettings['profileCard']['scheme'];
  avatarShape: SiteSettings['profileCard']['avatarShape'];
  greeting: string;
  subtitle: string;
  chip1: string;
  chip2: string;
  chip3: string;
  /** One item per line; split when saving. */
  about: string;
  stack: string;
  blocks: ReadmeBlock[];
  /** Always four slots; empty fields keep the card's default. */
  projects: ReadmeProjectSettings[];
  motion: boolean;
  showStats: boolean;
  theme: 'light' | 'dark';
  social: Record<string, string>;
}

/** The slices a page may send; the server validates and merges them. */
export type SettingsPatch = Partial<
  Pick<SiteSettings, 'seo' | 'github' | 'lanyard' | 'profileCard' | 'social'>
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
