import {
  ComponentType,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  FaBars,
  FaBroadcastTower,
  FaChartLine,
  FaChevronLeft,
  FaChevronRight,
  FaCloud,
  FaCodeBranch,
  FaDiscord,
  FaEnvelope,
  FaFileInvoiceDollar,
  FaGithub,
  FaGlobe,
  FaPalette,
  FaPlug,
  FaSearch,
  FaShareAlt,
  FaSignOutAlt,
  FaStar,
  FaTimes,
  FaTwitch,
} from 'react-icons/fa';
import { motion } from 'motion/react';
import {
  AdminSession,
  AdminSettingsResponse,
  ReadmePublish,
  SiteSettings,
} from '../../interfaces/admin';
import OverviewPage from './overview';
import AppearancePage from './appearance';
import ReadmePage, { README_BLOCKS } from './readme';
import SeoPage from './seo';
import SitePage from './site';
import SocialsPage from './socials';
import InvoicesPage from './invoices';
import EmailAdminPage from './email';
import GitAdminPage from './git';
import CommissionsAdminPage from './commissions';
import McpAdminPage from './mcp';
import ReviewsAdminPage from './reviews';
import TwitchPage from './twitch';
import PanelPage from './panel';
import type { AdminPageProps, FormState, SettingsPatch } from './types';
import {
  ApiError,
  Portal,
  PrimaryButton,
  Toasts,
  api,
  message,
  spring,
} from './ui';
import type { ToastItem } from './ui';
import { applyAppearance } from '../../utils/appearance';

interface PageDefinition {
  id: string;
  group: string;
  label: string;
  blurb: string;
  icon: ReactNode;
  component: ComponentType<AdminPageProps>;
}

/**
 * The sidebar is this list, split into groups. A new console page is one entry
 * plus its component: the shell loads the session and settings once and hands
 * every page the same props, so pages never repeat the fetch or the save
 * handling.
 */
const PAGES: PageDefinition[] = [
  {
    id: 'overview',
    group: 'Overview',
    label: 'Overview',
    blurb: 'Traffic, cache health and what the site is showing right now.',
    icon: <FaChartLine className="w-4 h-4" />,
    component: OverviewPage,
  },
  {
    id: 'readme',
    group: 'Website',
    label: 'README card',
    blurb:
      'Style the GitHub profile card your README shows, then copy the embed.',
    icon: <FaGithub className="w-4 h-4" />,
    component: ReadmePage,
  },
  {
    id: 'appearance',
    group: 'Website',
    label: 'Appearance',
    blurb:
      'The site palette: one seed colour, one Material 3 scheme and a corner style.',
    icon: <FaPalette className="w-4 h-4" />,
    component: AppearancePage,
  },
  {
    id: 'seo',
    group: 'Website',
    label: 'SEO',
    blurb: 'The page title and description people see in search and previews.',
    icon: <FaSearch className="w-4 h-4" />,
    component: SeoPage,
  },
  {
    id: 'socials',
    group: 'Website',
    label: 'Socials',
    blurb: 'The social links on the site and the keys Lanyard shares.',
    icon: <FaShareAlt className="w-4 h-4" />,
    component: SocialsPage,
  },
  {
    id: 'site',
    group: 'Website',
    label: 'Site',
    blurb: 'GitHub and Discord identity behind the profile and presence cards.',
    icon: <FaGlobe className="w-4 h-4" />,
    component: SitePage,
  },
  {
    id: 'twitch',
    group: 'Stream',
    label: 'Twitch',
    blurb: 'The channel, goal, subathon, stream screens and overlays.',
    icon: <FaTwitch className="w-4 h-4" />,
    component: TwitchPage,
  },
  {
    id: 'panel',
    group: 'Stream',
    label: 'Twitch panel',
    blurb: 'The About text and schedule the Twitch panel extension shows.',
    icon: <FaBroadcastTower className="w-4 h-4" />,
    component: PanelPage,
  },
  {
    id: 'reviews',
    group: 'Community',
    label: 'Reviews',
    blurb: 'Approve or deny reviews that visitors left on the public page.',
    icon: <FaStar className="w-4 h-4" />,
    component: ReviewsAdminPage,
  },
  {
    id: 'invoices',
    group: 'Billing',
    label: 'Invoices',
    blurb: 'Issue payment invoices, share their links and track what is paid.',
    icon: <FaFileInvoiceDollar className="w-4 h-4" />,
    component: InvoicesPage,
  },
  {
    id: 'email',
    group: 'Mail',
    label: 'Email',
    blurb:
      'Mailboxes on your domain, trusted access and the branded Resend emails.',
    icon: <FaEnvelope className="w-4 h-4" />,
    component: EmailAdminPage,
  },
  {
    id: 'git',
    group: 'Commissions',
    label: 'Git repos',
    blurb:
      'Commission repos from your GitHub account and the clients allowed to use them.',
    icon: <FaCodeBranch className="w-4 h-4" />,
    component: GitAdminPage,
  },
  {
    id: 'commissions',
    group: 'Commissions',
    label: 'Commissions',
    blurb:
      'Runtime settings, environment variables, setup keys, custom domains and hosts.',
    icon: <FaCloud className="w-4 h-4" />,
    component: CommissionsAdminPage,
  },
  {
    id: 'mcp',
    group: 'Commissions',
    label: 'MCP server',
    blurb:
      'The bearer token and endpoint for connecting AI agents through MCP.',
    icon: <FaPlug className="w-4 h-4" />,
    component: McpAdminPage,
  },
];

/** Sidebar groups, in the order their first page appears in `PAGES`. */
const PAGE_GROUPS: Array<{ name: string; pages: PageDefinition[] }> =
  PAGES.reduce<Array<{ name: string; pages: PageDefinition[] }>>(
    (groups, page) => {
      const group = groups.find((entry) => entry.name === page.group);
      if (group) group.pages.push(page);
      else groups.push({ name: page.group, pages: [page] });
      return groups;
    },
    [],
  );

const DEFAULT_PAGE = PAGES[0].id;
const SIDEBAR_KEY = 'nyxen.console.sidebar';
/** Matches the drawer's transform transition so it unmounts once it is off-screen. */
const DRAWER_MS = 300;

/** ISO time to the value a `datetime-local` input expects, in local time. */
const toLocalInput = (iso: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const toForm = (settings: SiteSettings): FormState => ({
  title: settings.seo.title,
  description: settings.seo.description,
  username: settings.github.username,
  userId: settings.lanyard.userId,
  twitchChannel: settings.twitch?.channel ?? '',
  twitchGoalEnabled: settings.twitch?.goal?.enabled ?? true,
  twitchGoalTitle: settings.twitch?.goal?.title ?? '',
  twitchGoalTarget: String(settings.twitch?.goal?.target ?? 0),
  twitchSubathonEnabled: settings.twitch?.subathon?.enabled ?? false,
  twitchSubathonEndsAt: toLocalInput(settings.twitch?.subathon?.endsAt ?? ''),
  twitchBonusSeconds: String(
    settings.twitch?.subathon?.bonusSecondsPerDollar ?? 0,
  ),
  twitchStartingTitle: settings.twitch?.screens?.starting?.title ?? '',
  twitchStartingMessage: settings.twitch?.screens?.starting?.message ?? '',
  twitchStartingAt: toLocalInput(
    settings.twitch?.screens?.starting?.startsAt ?? '',
  ),
  twitchBrbTitle: settings.twitch?.screens?.brb?.title ?? '',
  twitchBrbMessage: settings.twitch?.screens?.brb?.message ?? '',
  twitchExtensionAbout: settings.twitch?.extension?.about ?? '',
  twitchExtensionSchedule: (settings.twitch?.extension?.schedule ?? []).map(
    (entry) => ({ ...entry }),
  ),
  scheme: settings.profileCard.scheme,
  avatarShape: settings.profileCard.avatarShape,
  greeting: settings.profileCard.greeting,
  heroName: settings.profileCard.heroName ?? '',
  subtitle: settings.profileCard.subtitle,
  typing: settings.profileCard.typing ?? false,
  chips: settings.profileCard.chips ?? [],
  about: settings.profileCard.about ?? [],
  stackGroups: (settings.profileCard.stackGroups ?? []).map((group) => ({
    title: group.title,
    items: group.items,
  })),
  links: settings.profileCard.links ?? [],
  buttons: settings.profileCard.buttons ?? [],
  iconFill: settings.profileCard.iconFill ?? false,
  aboutTitle: settings.profileCard.aboutTitle ?? '',
  stackTitle: settings.profileCard.stackTitle ?? '',
  statsTitle: settings.profileCard.statsTitle ?? '',
  streakTitle: settings.profileCard.streakTitle ?? '',
  statsStars: settings.profileCard.statsLabels?.[0] ?? '',
  statsContributions: settings.profileCard.statsLabels?.[1] ?? '',
  statsRepos: settings.profileCard.statsLabels?.[2] ?? '',
  statsFollowers: settings.profileCard.statsLabels?.[3] ?? '',
  showLanguages: settings.profileCard.showLanguages ?? true,
  streakCurrent: settings.profileCard.streakCurrent ?? '',
  streakLongest: settings.profileCard.streakLongest ?? '',
  socialsVariant: settings.profileCard.socialsVariant ?? 'chip',
  socialsFill: settings.profileCard.socialsFill ?? 'tonal',
  socialsShape: settings.profileCard.socialsShape ?? 'cookie12',
  socialsCard: settings.profileCard.socialsCard ?? true,
  buttonsCard: settings.profileCard.buttonsCard ?? true,
  stack: settings.profileCard.stack.join(', '),
  blocks: settings.profileCard.blocks.length
    ? settings.profileCard.blocks
    : README_BLOCKS.map((block) => block.id),
  projects: [0, 1, 2, 3].map(
    (index) =>
      settings.profileCard.projects?.[index] ?? {
        repo: '',
        icon: '',
        shape: '',
      },
  ),
  motion: settings.profileCard.motion,
  showStats: settings.profileCard.showStats,
  theme: settings.profileCard.theme,
  appearanceSeed: settings.appearance?.seed ?? '',
  appearanceScheme: settings.appearance?.scheme ?? 'tonalSpot',
  appearanceMode: settings.appearance?.mode ?? 'dark',
  appearanceRadius: settings.appearance?.radius ?? 'round',
  homeProfile: settings.home?.profile ?? 'discord',
  social: { ...settings.social },
});

const pageFromHash = (): string => {
  const id = window.location.hash.replace(/^#/, '');
  return PAGES.some((page) => page.id === id) ? id : DEFAULT_PAGE;
};

const SignIn = ({ session }: { session: AdminSession | null }) => {
  const missing = [
    !session?.configured.discord && 'DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET',
    !session?.configured.adminId && 'ADMIN_DISCORD_ID',
  ].filter(Boolean) as string[];

  return (
    <div className="mx-auto max-w-xl">
      <div className="rounded-[32px] bg-panel p-6 text-center  sm:p-8">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[20px] bg-primary-soft text-primary">
          <FaDiscord className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-base-content">
          Admin console
        </h1>
        <p className="text-sm text-base-content/60 mt-2 mb-6 leading-relaxed">
          This page is private. Sign in with the Discord account the site owner
          configured; every other account is rejected by the server.
        </p>

        {missing.length > 0 ? (
          <div className="text-left text-xs text-base-content/60 rounded-[20px] bg-field p-4">
            <p className="text-base-content/80 font-medium mb-2">
              Sign-in is not configured yet
            </p>
            <p>
              Add {missing.join(' and ')} to the server&apos;s <code>.env</code>{' '}
              (see <code>server/.env.example</code>), plus the redirect URI
              <code> /api/admin/callback</code> on the Discord application, then
              restart the service.
            </p>
          </div>
        ) : (
          <PrimaryButton
            data-discord-login="/api/admin/login"
            onClick={() => (window.location.href = '/api/admin/login')}
          >
            <FaDiscord className="w-4 h-4" /> Sign in with Discord
          </PrimaryButton>
        )}
      </div>
    </div>
  );
};

/** Labels collapse to zero width, so the icon rail settles instead of popping. */
const labelClass = (collapsed: boolean): string =>
  `overflow-hidden whitespace-nowrap transition-all duration-300 ease-in-out ${
    collapsed ? 'max-w-0 opacity-0' : 'max-w-[12rem] opacity-100'
  }`;

const Sidebar = ({
  active,
  collapsed,
  onNavigate,
  onToggle,
  onClose,
  session,
  onSignOut,
}: {
  active: string;
  collapsed: boolean;
  onNavigate: (id: string) => void;
  onToggle: () => void;
  onClose?: () => void;
  session: AdminSession;
  onSignOut: () => void;
}) => (
  <div className="flex h-full flex-col overflow-hidden">
    <div
      className={`flex items-center gap-2 px-3 py-4 ${
        collapsed ? 'justify-center' : 'justify-between'
      }`}
    >
      <span
        className={`text-[11px] font-semibold uppercase tracking-[0.2em] text-base-content/40 ${labelClass(
          collapsed,
        )}`}
      >
        Console
      </span>
      <div className="flex items-center gap-1">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="grid h-8 w-8 place-items-center rounded-full bg-field text-base-content/60 lg:hidden"
          >
            <FaTimes className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden h-8 w-8 place-items-center rounded-full bg-field text-base-content/60 transition-colors hover:text-base-content lg:inline-grid"
        >
          {collapsed ? (
            <FaChevronRight className="w-3 h-3" />
          ) : (
            <FaChevronLeft className="w-3 h-3" />
          )}
        </button>
      </div>
    </div>

    <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
      {PAGE_GROUPS.map((group, groupIndex) => (
        <div key={group.name}>
          {groupIndex > 0 &&
            (collapsed ? (
              <div
                aria-hidden="true"
                className="mx-auto mb-1.5 h-px w-6 bg-line"
              />
            ) : (
              <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-base-content/35">
                {group.name}
              </p>
            ))}
          <div className="space-y-1">
            {group.pages.map((page) => {
              const selected = page.id === active;
              return (
                <motion.button
                  key={page.id}
                  type="button"
                  onClick={() => onNavigate(page.id)}
                  title={collapsed ? page.label : undefined}
                  aria-current={selected ? 'page' : undefined}
                  whileTap={{ scale: 0.97 }}
                  transition={spring}
                  className={`relative flex w-full items-center rounded-full py-2 text-sm transition-colors duration-200 ${
                    collapsed ? 'justify-center px-0 gap-0' : 'gap-3 px-2.5'
                  } ${
                    selected
                      ? 'font-medium text-primary-content'
                      : 'text-base-content/60 hover:bg-tint hover:text-base-content'
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="admin-nav-active"
                      transition={spring}
                      className="absolute inset-0 rounded-full bg-primary"
                    />
                  )}
                  <span
                    className={`relative flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full ${
                      selected ? 'bg-primary-soft text-primary' : 'bg-tint'
                    }`}
                  >
                    {page.icon}
                  </span>
                  <span className={`relative ${labelClass(collapsed)}`}>
                    {page.label}
                  </span>
                </motion.button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>

    <div className="border-t border-line p-2">
      <div
        className={`flex rounded-xl px-2 py-2 transition-all duration-300 ${
          collapsed ? 'flex-col items-center gap-1' : 'items-center gap-2'
        }`}
      >
        {session.user?.avatar ? (
          <img
            src={session.user.avatar}
            alt=""
            className="w-7 h-7 rounded-full flex-shrink-0"
          />
        ) : (
          <span className="w-7 h-7 rounded-full bg-primary-soft text-primary flex items-center justify-center flex-shrink-0">
            <FaDiscord className="w-3.5 h-3.5" />
          </span>
        )}
        <span
          className={`text-xs text-base-content/80 truncate flex-1 ${labelClass(
            collapsed,
          )}`}
        >
          {session.user?.username}
        </span>
        <button
          type="button"
          onClick={onSignOut}
          aria-label="Sign out"
          title="Sign out"
          className={`grid h-8 w-8 flex-shrink-0 place-items-center rounded-full text-base-content/50 transition-colors hover:bg-field hover:text-base-content ${labelClass(
            collapsed,
          )}`}
        >
          <FaSignOutAlt className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </div>
);

const AdminPage = () => {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [settings, setSettings] = useState<AdminSettingsResponse | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [readme, setReadme] = useState<ReadmePublish | null>(null);

  const [active, setActive] = useState(pageFromHash);
  const [collapsed, setCollapsed] = useState(
    () => window.localStorage.getItem(SIDEBAR_KEY) === 'collapsed',
  );
  const [menuOpen, setMenuOpen] = useState(false);
  /** The drawer stays mounted while it slides out, then unmounts. */
  const [menuMounted, setMenuMounted] = useState(false);
  const [menuShown, setMenuShown] = useState(false);

  useEffect(() => {
    if (menuOpen) {
      const frame = requestAnimationFrame(() => setMenuShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setMenuShown(false);
    if (!menuMounted) return;
    const timer = window.setTimeout(() => setMenuMounted(false), DRAWER_MS);
    return () => window.clearTimeout(timer);
  }, [menuOpen, menuMounted]);

  const loadSettings = useCallback(async () => {
    const data = await api<AdminSettingsResponse>('/api/admin/settings');
    setSettings(data);
    setForm(toForm(data.settings));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const current = await api<AdminSession>('/api/admin/session');
        if (cancelled) return;
        setSession(current);
        if (current.authenticated) await loadSettings();
      } catch (err) {
        if (!cancelled) setError(message(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSettings]);

  useEffect(() => {
    const onHashChange = () => setActive(pageFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((id: string) => {
    window.location.hash = id;
    setActive(id);
    setMenuOpen(false);
  }, []);

  const openMenu = useCallback(() => {
    setMenuMounted(true);
    setMenuOpen(true);
  }, []);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const toggleSidebar = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
      return next;
    });
  }, []);

  // Save feedback appears where the eye already is, not at the top of the page.
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastId = useRef(0);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (tone: ToastItem['tone'], text: string) => {
      const id = (toastId.current += 1);
      setToasts((current) => [...current, { id, tone, text }]);
      toastTimers.current.set(
        id,
        setTimeout(() => dismissToast(id), 4000),
      );
    },
    [dismissToast],
  );

  // A failed load and the README result read as toasts, not as cards at the top
  // of the page. The state stays, so the message is still there for a retry.
  useEffect(() => {
    if (error) pushToast('error', error);
  }, [error, pushToast]);

  useEffect(() => {
    if (!readme) return;
    if (readme.error) {
      pushToast('error', `README not updated: ${readme.error}`);
      return;
    }
    pushToast(
      'success',
      `${readme.updated ? 'README updated in' : 'README already up to date in'} ${
        readme.repo ?? 'your profile repository'
      }`,
    );
  }, [readme, pushToast]);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const handleExpired = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      setSession((current) =>
        current ? { ...current, authenticated: false, user: null } : current,
      );
      setSettings(null);
      setForm(null);
      return true;
    }
    return false;
  }, []);

  const save = useCallback(
    async (patch: SettingsPatch) => {
      setSaving(true);
      setSavedAt(null);
      setError(null);
      try {
        const result = await api<{
          settings: SiteSettings;
          readme?: ReadmePublish;
        }>('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify(patch),
        });
        setReadme(result.readme ?? null);
        setSettings((current) =>
          current
            ? {
                ...current,
                settings: result.settings,
                integrations: {
                  ...current.integrations,
                  lanyard: {
                    ...current.integrations.lanyard,
                    userId: result.settings.lanyard.userId,
                  },
                },
              }
            : current,
        );
        setForm(toForm(result.settings));
        // A saved palette takes effect at once across the whole site.
        applyAppearance(result.settings.appearance);
        setSavedAt(new Date().toLocaleTimeString());
        pushToast('success', 'Settings saved');
      } catch (err) {
        if (!handleExpired(err)) pushToast('error', message(err));
      } finally {
        setSaving(false);
      }
    },
    [handleExpired, pushToast],
  );

  const signOut = async () => {
    try {
      await api('/api/admin/logout', { method: 'POST' });
    } catch (err) {
      if (!handleExpired(err)) setError(message(err));
    }
    setSession((current) =>
      current ? { ...current, authenticated: false, user: null } : current,
    );
    setSettings(null);
    setForm(null);
  };

  const page = useMemo(
    () => PAGES.find((entry) => entry.id === active) ?? PAGES[0],
    [active],
  );

  const patchForm = useCallback((patch: Partial<FormState>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }, []);

  if (loading) {
    return (
      <div className="max-w-xl mx-auto">
        <div className="rounded-[32px] bg-panel p-8 ">
          <div className="h-24 w-full animate-pulse rounded-[20px] bg-field" />
        </div>
      </div>
    );
  }

  if (!session?.authenticated) return <SignIn session={session} />;
  if (!settings || !form) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="animate-pulse rounded-2xl bg-tint-strong h-48 w-full" />
      </div>
    );
  }

  const Page = page.component;

  return (
    <div className="max-w-6xl mx-auto">
      <div className="lg:flex lg:gap-6 lg:items-start">
        {/* Desktop sidebar: an icon rail once collapsed. */}
        <aside
          className={`sticky top-6 hidden overflow-hidden rounded-[28px] bg-panel  transition-[width] duration-300 ease-in-out lg:block ${
            collapsed ? 'w-16' : 'w-56'
          }`}
        >
          <Sidebar
            active={page.id}
            collapsed={collapsed}
            onNavigate={navigate}
            onToggle={toggleSidebar}
            session={session}
            onSignOut={() => void signOut()}
          />
        </aside>

        <div className="flex-1 min-w-0">
          <header className="mb-6 flex items-start gap-3">
            <button
              type="button"
              onClick={openMenu}
              aria-label="Open menu"
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-tint text-base-content/70 lg:hidden"
            >
              <FaBars className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="mb-1.5 inline-flex rounded-full bg-primary-soft px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
                Admin console
              </p>
              <h1 className="text-3xl font-semibold tracking-[-0.02em] text-base-content sm:text-4xl">
                {page.label}
              </h1>
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-base-content/50">
                {page.blurb}
              </p>
            </div>
          </header>

          <motion.div
            key={page.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={spring}
          >
            <Page
              form={form}
              set={patchForm}
              save={save}
              saving={saving}
              savedAt={savedAt}
              settings={settings}
              onExpired={handleExpired}
              notify={pushToast}
            />
          </motion.div>
        </div>
      </div>

      <Toasts items={toasts} onDismiss={dismissToast} />

      {/* Mobile drawer: the same navigation, over the content and the nav. */}
      {menuMounted && (
        <Portal>
          <div
            className={`fixed inset-0 z-[60] lg:hidden transition-opacity duration-300 ${
              menuShown ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <button
              type="button"
              aria-label="Close menu"
              onClick={closeMenu}
              className="absolute inset-0 scrim"
            />
            <div
              className={`relative h-full w-64 bg-panel shadow-2xl  transition-transform duration-300 ease-out ${
                menuShown ? 'translate-x-0' : '-translate-x-full'
              }`}
            >
              <Sidebar
                active={page.id}
                collapsed={false}
                onNavigate={navigate}
                onToggle={toggleSidebar}
                onClose={closeMenu}
                session={session}
                onSignOut={() => void signOut()}
              />
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
};

export default AdminPage;
