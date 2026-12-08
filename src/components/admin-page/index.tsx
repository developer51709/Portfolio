import {
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  FaChartLine,
  FaCheck,
  FaDiscord,
  FaHeadphones,
  FaKey,
  FaMusic,
  FaPlus,
  FaSignOutAlt,
  FaSpotify,
  FaTrash,
} from 'react-icons/fa';
import {
  AdminSession,
  AdminSettingsResponse,
  LanyardListResponse,
  ListeningSource,
  SiteSettings,
} from '../../interfaces/admin';

const inputClass =
  'w-full rounded-xl bg-base-content/5 border border-base-content/10 px-3 py-2 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:border-primary/60';

const labelClass =
  'block text-[11px] font-medium uppercase tracking-widest text-base-content/40 mb-1.5';

const SOCIAL_LABELS: Record<string, string> = {
  stackoverflow: 'Stack Overflow',
  researchgate: 'ResearchGate',
  bluesky: 'Bluesky',
  x: 'X',
  dev: 'DEV',
  discord: 'Discord',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  twitch: 'Twitch',
};

const socialLabel = (key: string): string =>
  SOCIAL_LABELS[key] ??
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^\w/, (c) => c.toUpperCase());

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      body?.error ?? `Request failed (${response.status})`,
    );
  }
  return body as T;
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong';

interface FormState {
  title: string;
  description: string;
  username: string;
  userId: string;
  listeningSource: ListeningSource;
  listenbrainzUsername: string;
  statsfmUsername: string;
  social: Record<string, string>;
}

const toForm = (settings: SiteSettings): FormState => ({
  title: settings.seo.title,
  description: settings.seo.description,
  username: settings.github.username,
  userId: settings.lanyard.userId,
  listeningSource: settings.listening.source,
  listenbrainzUsername: settings.listening.listenbrainzUsername,
  statsfmUsername: settings.listening.statsfmUsername,
  social: { ...settings.social },
});

const Banner = ({
  tone,
  children,
}: {
  tone: 'error' | 'success';
  children: ReactNode;
}) => (
  <div
    className={`rounded-xl border px-4 py-3 text-sm ${
      tone === 'error'
        ? 'border-error/40 bg-error/10 text-error'
        : 'border-success/40 bg-success/10 text-success'
    }`}
  >
    {children}
  </div>
);

const Section = ({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) => (
  <section className="card card-body shadow-xl p-5 sm:p-6">
    <div className="flex items-start gap-3 mb-5">
      <span className="flex items-center justify-center w-9 h-9 rounded-xl bg-primary/10 text-primary flex-shrink-0">
        {icon}
      </span>
      <div>
        <h2 className="text-sm font-semibold text-base-content">{title}</h2>
        <p className="text-xs text-base-content/50 mt-0.5">{description}</p>
      </div>
    </div>
    {children}
  </section>
);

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

const AdminPage = () => {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [settings, setSettings] = useState<AdminSettingsResponse | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const [kv, setKv] = useState<LanyardListResponse | null>(null);
  const [kvError, setKvError] = useState<string | null>(null);
  const [kvLoading, setKvLoading] = useState(false);
  const [kvBusy, setKvBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState({ key: '', value: '' });

  const [spotifyBusy, setSpotifyBusy] = useState(false);
  const flash = useMemo(
    () => new URLSearchParams(window.location.search).get('spotify'),
    [],
  );

  const loadSettings = useCallback(async () => {
    const data = await api<AdminSettingsResponse>('/api/admin/settings');
    setSettings(data);
    setForm(toForm(data.settings));
  }, []);

  const loadKv = useCallback(async () => {
    setKvLoading(true);
    setKvError(null);
    try {
      setKv(await api<LanyardListResponse>('/api/admin/lanyard/kv'));
    } catch (err) {
      setKv(null);
      setKvError(message(err));
    } finally {
      setKvLoading(false);
    }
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

  // Reload the KV list whenever the configured Discord id changes.
  useEffect(() => {
    const lanyard = settings?.integrations.lanyard;
    if (lanyard?.keyConfigured && lanyard.userId) void loadKv();
  }, [settings, loadKv]);

  const signedIn = Boolean(session?.authenticated);

  const socialKeys = useMemo(() => {
    const configSocial = (CONFIG.social ?? {}) as Record<string, unknown>;
    const known = Object.keys(settings?.settings.social ?? {});
    return Object.keys(configSocial).filter(
      (key) => known.length === 0 || known.includes(key),
    );
  }, [settings]);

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

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    setSavedAt(null);
    setError(null);
    try {
      const result = await api<{ settings: SiteSettings }>(
        '/api/admin/settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            seo: { title: form.title, description: form.description },
            github: { username: form.username },
            lanyard: { userId: form.userId },
            listening: {
              source: form.listeningSource,
              listenbrainzUsername: form.listenbrainzUsername,
              statsfmUsername: form.statsfmUsername,
            },
            social: form.social,
          }),
        },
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
  };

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

  const saveKv = async (event: FormEvent) => {
    event.preventDefault();
    const key = draft.key.trim();
    if (!key) return;
    setKvBusy(key);
    setKvError(null);
    try {
      await api(`/api/admin/lanyard/kv/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify({ value: draft.value }),
      });
      setDraft({ key: '', value: '' });
      await loadKv();
    } catch (err) {
      if (!handleExpired(err)) setKvError(message(err));
    } finally {
      setKvBusy(null);
    }
  };

  const deleteKv = async (key: string) => {
    if (!window.confirm(`Delete the Lanyard key “${key}”?`)) return;
    setKvBusy(key);
    setKvError(null);
    try {
      await api(`/api/admin/lanyard/kv/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      await loadKv();
    } catch (err) {
      if (!handleExpired(err)) setKvError(message(err));
    } finally {
      setKvBusy(null);
    }
  };

  const disconnectSpotify = async () => {
    setSpotifyBusy(true);
    setError(null);
    try {
      await api('/api/admin/spotify/disconnect', { method: 'POST' });
      await loadSettings();
    } catch (err) {
      if (!handleExpired(err)) setError(message(err));
    } finally {
      setSpotifyBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-xl mx-auto">
        <div className="card card-body shadow-xl p-8">
          <div className="animate-pulse rounded-xl bg-base-content/10 h-24 w-full" />
        </div>
      </div>
    );
  }

  if (!signedIn || !session) return <SignIn session={session} />;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-base-content/40 mb-2">
            Owner only
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-base-content">
            Admin console
          </h1>
          <p className="text-sm text-base-content/50 mt-1">
            Site info, Spotify and Lanyard, without a rebuild.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 glass-surface rounded-full pl-1.5 pr-3 py-1.5">
            {session.user?.avatar ? (
              <img
                src={session.user.avatar}
                alt=""
                className="w-7 h-7 rounded-full"
              />
            ) : (
              <span className="w-7 h-7 rounded-full bg-primary/20 text-primary flex items-center justify-center">
                <FaDiscord className="w-3.5 h-3.5" />
              </span>
            )}
            <span className="text-xs text-base-content/80 max-w-[10rem] truncate">
              {session.user?.username}
            </span>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="btn btn-sm btn-ghost gap-2 rounded-full text-base-content/60"
          >
            <FaSignOutAlt className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
      </header>

      {flash === 'connected' && (
        <Banner tone="success">Spotify is connected.</Banner>
      )}
      {flash === 'denied' && (
        <Banner tone="error">Spotify access was denied.</Banner>
      )}
      {error && <Banner tone="error">{error}</Banner>}

      <form onSubmit={onSave} className="space-y-6">
        <Section
          icon={<FaCheck className="w-4 h-4" />}
          title="Site info"
          description="Overrides gitprofile.config.ts at runtime. Empty fields keep the repository value."
        >
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>Title</span>
                <input
                  className={inputClass}
                  value={form?.title ?? ''}
                  maxLength={120}
                  placeholder={CONFIG.seo?.title ?? ''}
                  onChange={(event) =>
                    setForm((current) =>
                      current
                        ? { ...current, title: event.target.value }
                        : current,
                    )
                  }
                />
                <span className="block text-[11px] text-base-content/30 mt-1 text-right">
                  {form?.title.length ?? 0}/120
                </span>
              </label>
              <label className="block">
                <span className={labelClass}>Description</span>
                <input
                  className={inputClass}
                  value={form?.description ?? ''}
                  maxLength={300}
                  placeholder={CONFIG.seo?.description ?? ''}
                  onChange={(event) =>
                    setForm((current) =>
                      current
                        ? { ...current, description: event.target.value }
                        : current,
                    )
                  }
                />
                <span className="block text-[11px] text-base-content/30 mt-1 text-right">
                  {form?.description.length ?? 0}/300
                </span>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>GitHub username</span>
                <input
                  className={inputClass}
                  value={form?.username ?? ''}
                  placeholder={CONFIG.github.username}
                  onChange={(event) =>
                    setForm((current) =>
                      current
                        ? { ...current, username: event.target.value }
                        : current,
                    )
                  }
                />
              </label>
              <label className="block">
                <span className={labelClass}>Discord user id (Lanyard)</span>
                <input
                  className={inputClass}
                  value={form?.userId ?? ''}
                  placeholder={CONFIG.lanyard?.userId ?? ''}
                  inputMode="numeric"
                  onChange={(event) =>
                    setForm((current) =>
                      current
                        ? { ...current, userId: event.target.value }
                        : current,
                    )
                  }
                />
              </label>
            </div>

            <div>
              <p className={labelClass}>Social handles</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {socialKeys.map((key) => (
                  <label key={key} className="block">
                    <span className="block text-[11px] text-base-content/45 mb-1">
                      {socialLabel(key)}
                    </span>
                    <input
                      className={inputClass}
                      value={form?.social[key] ?? ''}
                      placeholder={
                        ((CONFIG.social ?? {}) as Record<string, string>)[
                          key
                        ] ?? ''
                      }
                      onChange={(event) =>
                        setForm((current) =>
                          current
                            ? {
                                ...current,
                                social: {
                                  ...current.social,
                                  [key]: event.target.value,
                                },
                              }
                            : current,
                        )
                      }
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                className="btn btn-primary btn-sm rounded-full px-5"
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save changes'}
              </button>
              {savedAt && (
                <span className="text-xs text-success">Saved at {savedAt}</span>
              )}
            </div>
          </div>
        </Section>
      </form>

      <Section
        icon={<FaMusic className="w-4 h-4" />}
        title="Listening"
        description="Which source the /listening page shows. Switching replaces the page; it does not connect anything."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={labelClass}>Source</span>
            <select
              className={inputClass}
              value={form?.listeningSource ?? 'spotify'}
              onChange={(event) =>
                setForm((current) =>
                  current
                    ? {
                        ...current,
                        listeningSource: event.target.value as ListeningSource,
                      }
                    : current,
                )
              }
            >
              <option value="spotify">Spotify</option>
              <option value="listenbrainz">ListenBrainz</option>
              <option value="statsfm">stats.fm</option>
            </select>
          </label>
          <label className="block">
            <span className={labelClass}>ListenBrainz username</span>
            <input
              className={inputClass}
              value={form?.listenbrainzUsername ?? ''}
              maxLength={64}
              placeholder={
                settings?.integrations.listenbrainz.username || 'username'
              }
              onChange={(event) =>
                setForm((current) =>
                  current
                    ? { ...current, listenbrainzUsername: event.target.value }
                    : current,
                )
              }
            />
          </label>
          <label className="block">
            <span className={labelClass}>stats.fm username</span>
            <input
              className={inputClass}
              value={form?.statsfmUsername ?? ''}
              maxLength={64}
              placeholder="username"
              onChange={(event) =>
                setForm((current) =>
                  current
                    ? { ...current, statsfmUsername: event.target.value }
                    : current,
                )
              }
            />
          </label>
        </div>

        {form?.listeningSource === 'statsfm' && (
          <p className="text-xs text-base-content/45 mt-3 flex items-center gap-1.5">
            <FaChartLine className="w-3 h-3" />
            stats.fm serves a public profile, so no key is needed. The profile
            has to be public and connected to Spotify there.
          </p>
        )}

        {form?.listeningSource === 'listenbrainz' && (
          <p className="text-xs text-base-content/45 mt-3 flex items-center gap-1.5">
            <FaHeadphones className="w-3 h-3" />
            Listens come from ListenBrainz, which needs no key. Save the
            username and the page switches.
            {!settings?.integrations.listenbrainz.tokenConfigured && (
              <span className="text-base-content/35">
                An optional LISTENBRAINZ_TOKEN raises the rate limit.
              </span>
            )}
          </p>
        )}
      </Section>

      <Section
        icon={<FaSpotify className="w-4 h-4" />}
        title="Spotify"
        description="Powers the listening page when Spotify is the source. The refresh token is stored on the server, never in the browser."
      >
        {settings?.integrations.spotify.connected ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex-1">
              <p className="text-sm text-base-content">
                Connected
                {settings.integrations.spotify.account?.displayName
                  ? ` as ${settings.integrations.spotify.account.displayName}`
                  : ''}
              </p>
              <p className="text-xs text-base-content/45 mt-1">
                Recently played and currently playing are read with this
                account.
              </p>
              {settings.integrations.spotify.account?.premium === false && (
                <p className="text-xs text-warning mt-2">
                  This is a Spotify Free account. Spotify requires Premium for
                  the Web API, so live now-playing may stay unavailable until
                  the account is upgraded.
                </p>
              )}
              {settings.integrations.spotify.account?.premium === true && (
                <p className="text-xs text-base-content/40 mt-2">
                  Spotify Premium, so the Web API can read your live playback.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={disconnectSpotify}
              disabled={spotifyBusy}
              className="btn btn-sm btn-outline rounded-full self-start"
            >
              {spotifyBusy ? 'Disconnecting…' : 'Disconnect'}
            </button>
          </div>
        ) : settings?.integrations.spotify.appConfigured ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <p className="text-sm text-base-content/60 flex-1">
              No account connected yet.
            </p>
            <a
              href="/api/admin/spotify/login"
              className="btn btn-sm btn-primary gap-2 rounded-full self-start"
            >
              <FaSpotify className="w-3.5 h-3.5" /> Connect Spotify
            </a>
          </div>
        ) : (
          <p className="text-xs text-base-content/50">
            Add <code>SPOTIFY_CLIENT_ID</code> and{' '}
            <code>SPOTIFY_CLIENT_SECRET</code> to the server environment to
            connect an account here.
          </p>
        )}
      </Section>

      <Section
        icon={<FaKey className="w-4 h-4" />}
        title="Lanyard KV"
        description="Edits the key-value store Lanyard exposes with your presence."
      >
        {!settings?.integrations.lanyard.keyConfigured ? (
          <p className="text-xs text-base-content/50">
            Add <code>LANYARD_API_KEY</code> to the server environment (DM the
            Lanyard bot with <code>/apikey</code>) to manage keys here.
          </p>
        ) : !settings.integrations.lanyard.userId ? (
          <p className="text-xs text-base-content/50">
            Set your Discord user id above and save, then the keys will load.
          </p>
        ) : (
          <div className="space-y-4">
            {kvError && <Banner tone="error">{kvError}</Banner>}

            {kvLoading && !kv ? (
              <div className="animate-pulse rounded-xl bg-base-content/10 h-20 w-full" />
            ) : kv && kv.keys.length > 0 ? (
              <div className="space-y-2">
                {kv.keys.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-start gap-3 glass-surface rounded-xl px-3 py-2.5"
                  >
                    <code className="text-xs text-primary flex-shrink-0 pt-0.5">
                      {entry.key}
                    </code>
                    <span className="text-xs text-base-content/70 flex-1 break-all whitespace-pre-wrap">
                      {entry.value || (
                        <span className="text-base-content/30">(empty)</span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({ key: entry.key, value: entry.value })
                      }
                      className="btn btn-xs btn-ghost rounded-full text-base-content/60 flex-shrink-0"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteKv(entry.key)}
                      disabled={kvBusy === entry.key}
                      aria-label={`Delete ${entry.key}`}
                      className="btn btn-xs btn-ghost rounded-full text-error/80 flex-shrink-0"
                    >
                      <FaTrash className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-base-content/40">
                No keys yet. Add one below.
              </p>
            )}

            <form
              onSubmit={saveKv}
              className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end"
            >
              <label className="block">
                <span className={labelClass}>Key</span>
                <input
                  className={inputClass}
                  value={draft.key}
                  placeholder="location"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      key: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="block">
                <span className={labelClass}>Value</span>
                <input
                  className={inputClass}
                  value={draft.value}
                  maxLength={30000}
                  placeholder="United Kingdom"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      value: event.target.value,
                    }))
                  }
                />
              </label>
              <button
                type="submit"
                disabled={!draft.key.trim() || Boolean(kvBusy)}
                className="btn btn-sm btn-primary gap-2 rounded-full"
              >
                <FaPlus className="w-3 h-3" /> Save key
              </button>
            </form>
          </div>
        )}
      </Section>
    </div>
  );
};

export default AdminPage;
