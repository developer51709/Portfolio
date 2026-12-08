import {
  ComponentType,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  FaBars,
  FaChartLine,
  FaChevronLeft,
  FaChevronRight,
  FaDiscord,
  FaGlobe,
  FaSearch,
  FaShareAlt,
  FaSignOutAlt,
  FaTimes,
} from 'react-icons/fa';
import {
  AdminSession,
  AdminSettingsResponse,
  SiteSettings,
} from '../../interfaces/admin';
import OverviewPage from './overview';
import SeoPage from './seo';
import SitePage from './site';
import SocialsPage from './socials';
import type { AdminPageProps, FormState, SettingsPatch } from './types';
import { ApiError, Banner, api, message } from './ui';

interface PageDefinition {
  id: string;
  label: string;
  blurb: string;
  icon: ReactNode;
  component: ComponentType<AdminPageProps>;
}

/**
 * The sidebar is this list. A new console page is one entry plus its component:
 * the shell loads the session and settings once and hands every page the same
 * props, so pages never repeat the fetch or the save handling.
 */
const PAGES: PageDefinition[] = [
  {
    id: 'overview',
    label: 'Overview',
    blurb: 'Traffic, cache health and what the site is showing right now.',
    icon: <FaChartLine className="w-4 h-4" />,
    component: OverviewPage,
  },
  {
    id: 'seo',
    label: 'SEO',
    blurb: 'The page title and description people see in search and previews.',
    icon: <FaSearch className="w-4 h-4" />,
    component: SeoPage,
  },
  {
    id: 'socials',
    label: 'Socials',
    blurb: 'The social links on the site and the keys Lanyard shares.',
    icon: <FaShareAlt className="w-4 h-4" />,
    component: SocialsPage,
  },
  {
    id: 'site',
    label: 'Site',
    blurb: 'GitHub and Discord identity behind the profile and presence cards.',
    icon: <FaGlobe className="w-4 h-4" />,
    component: SitePage,
  },
];

const DEFAULT_PAGE = PAGES[0].id;
const SIDEBAR_KEY = 'nyxen.console.sidebar';

const toForm = (settings: SiteSettings): FormState => ({
  title: settings.seo.title,
  description: settings.seo.description,
  username: settings.github.username,
  userId: settings.lanyard.userId,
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
    <div className="max-w-xl mx-auto">
      <div className="card card-body shadow-xl p-6 sm:p-8 text-center">
        <div className="mx-auto flex items-center justify-center w-12 h-12 rounded-2xl bg-primary/10 text-primary mb-4">
          <FaDiscord className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-base-content">Admin console</h1>
        <p className="text-sm text-base-content/60 mt-2 mb-6 leading-relaxed">
          This page is private. Sign in with the Discord account the site owner
          configured; every other account is rejected by the server.
        </p>

        {missing.length > 0 ? (
          <div className="text-left text-xs text-base-content/60 glass-surface rounded-xl p-4">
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
          <a
            href="/api/admin/login"
            className="btn btn-primary glass-btn gap-2 rounded-full px-6 self-center"
          >
            <FaDiscord className="w-4 h-4" /> Sign in with Discord
          </a>
        )}
      </div>
    </div>
  );
};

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
  <div className="flex h-full flex-col">
    <div
      className={`flex items-center gap-2 px-3 py-4 ${
        collapsed ? 'justify-center' : 'justify-between'
      }`}
    >
      {!collapsed && (
        <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-base-content/40">
          Console
        </span>
      )}
      <div className="flex items-center gap-1">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="btn btn-xs btn-ghost rounded-full lg:hidden"
          >
            <FaTimes className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="btn btn-xs btn-ghost rounded-full hidden lg:inline-flex"
        >
          {collapsed ? (
            <FaChevronRight className="w-3 h-3" />
          ) : (
            <FaChevronLeft className="w-3 h-3" />
          )}
        </button>
      </div>
    </div>

    <nav className="flex-1 space-y-1 px-2">
      {PAGES.map((page) => {
        const selected = page.id === active;
        return (
          <button
            key={page.id}
            type="button"
            onClick={() => onNavigate(page.id)}
            title={collapsed ? page.label : undefined}
            aria-current={selected ? 'page' : undefined}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors ${
              collapsed ? 'justify-center px-0' : ''
            } ${
              selected
                ? 'bg-primary/15 text-primary font-medium'
                : 'text-base-content/60 hover:bg-base-content/5 hover:text-base-content'
            }`}
          >
            {page.icon}
            {!collapsed && <span className="truncate">{page.label}</span>}
          </button>
        );
      })}
    </nav>

    <div className="border-t border-base-content/10 p-2">
      <div
        className={`flex items-center gap-2 rounded-xl px-2 py-2 ${
          collapsed ? 'justify-center' : ''
        }`}
      >
        {session.user?.avatar ? (
          <img
            src={session.user.avatar}
            alt=""
            className="w-7 h-7 rounded-full flex-shrink-0"
          />
        ) : (
          <span className="w-7 h-7 rounded-full bg-primary/20 text-primary flex items-center justify-center flex-shrink-0">
            <FaDiscord className="w-3.5 h-3.5" />
          </span>
        )}
        {!collapsed && (
          <span className="text-xs text-base-content/80 truncate flex-1">
            {session.user?.username}
          </span>
        )}
        {!collapsed && (
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="btn btn-xs btn-ghost rounded-full text-base-content/50"
          >
            <FaSignOutAlt className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {collapsed && (
        <button
          type="button"
          onClick={onSignOut}
          aria-label="Sign out"
          title="Sign out"
          className="btn btn-xs btn-ghost rounded-full w-full mt-1 text-base-content/50"
        >
          <FaSignOutAlt className="w-3.5 h-3.5" />
        </button>
      )}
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

  const [active, setActive] = useState(pageFromHash);
  const [collapsed, setCollapsed] = useState(
    () => window.localStorage.getItem(SIDEBAR_KEY) === 'collapsed',
  );
  const [menuOpen, setMenuOpen] = useState(false);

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

  const toggleSidebar = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
      return next;
    });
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
        const result = await api<{ settings: SiteSettings }>(
          '/api/admin/settings',
          { method: 'PUT', body: JSON.stringify(patch) },
        );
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
        setSavedAt(new Date().toLocaleTimeString());
      } catch (err) {
        if (!handleExpired(err)) setError(message(err));
      } finally {
        setSaving(false);
      }
    },
    [handleExpired],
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
        <div className="card card-body shadow-xl p-8">
          <div className="animate-pulse rounded-xl bg-base-content/10 h-24 w-full" />
        </div>
      </div>
    );
  }

  if (!session?.authenticated) return <SignIn session={session} />;
  if (!settings || !form) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="animate-pulse rounded-2xl bg-base-content/10 h-48 w-full" />
      </div>
    );
  }

  const Page = page.component;

  return (
    <div className="max-w-6xl mx-auto">
      <div className="lg:flex lg:gap-6 lg:items-start">
        {/* Desktop sidebar: an icon rail once collapsed. */}
        <aside
          className={`hidden lg:block sticky top-6 glass-surface rounded-2xl transition-[width] duration-200 ${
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
          <header className="flex items-start gap-3 mb-6">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              className="btn btn-sm btn-ghost rounded-full lg:hidden"
            >
              <FaBars className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-[0.2em] text-base-content/40 mb-1">
                Admin
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-base-content">
                {page.label}
              </h1>
              <p className="text-sm text-base-content/50 mt-1">{page.blurb}</p>
            </div>
          </header>

          {error && (
            <div className="mb-4">
              <Banner tone="error">{error}</Banner>
            </div>
          )}

          <Page
            form={form}
            set={patchForm}
            save={save}
            saving={saving}
            savedAt={savedAt}
            settings={settings}
            onExpired={handleExpired}
          />
        </div>
      </div>

      {/* Mobile drawer: the same navigation, over the content. */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-black/50"
          />
          <div className="relative h-full w-64 glass-surface shadow-2xl">
            <Sidebar
              active={page.id}
              collapsed={false}
              onNavigate={navigate}
              onToggle={toggleSidebar}
              onClose={() => setMenuOpen(false)}
              session={session}
              onSignOut={() => void signOut()}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminPage;
