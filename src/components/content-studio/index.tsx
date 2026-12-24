import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { FaBroadcastTower, FaMagic, FaSignOutAlt } from 'react-icons/fa';
import { fadeUp } from '../../utils/motion';
import { Toasts, type ToastItem } from '../admin-page/ui';
import StudioPage from '../studio-page';
import IntroVideoTool from './intro-video';

type StudioTab = 'create' | 'live';
type StreamRole = 'owner' | 'producer' | 'overlay';

interface StreamSession {
  role: StreamRole | null;
  name: string;
}

const ROLE_LABELS: Record<StreamRole, string> = {
  owner: 'Owner',
  producer: 'Producer',
  overlay: 'Overlay crew',
};

const TABS: Array<{ id: StudioTab; label: string }> = [
  { id: 'create', label: 'Content' },
  { id: 'live', label: 'Live stream' },
];

/**
 * The studio: content tools and the live control room in one place.
 *
 * The `stream.` subdomain opens here. The Content tab holds the creator tools
 * (the intro video maker is the first), and the Live stream tab holds the
 * existing control room. Sign-in uses the stream session: the site owner gets
 * the content tools, and invited collaborators keep the control room.
 */
const ContentStudioPage = () => {
  const reduce = useReducedMotion();
  const [session, setSession] = useState<StreamSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<StudioTab>('create');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastId = useRef(0);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismissToast = useCallback((id: number): void => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (tone: ToastItem['tone'], text: string): void => {
      const id = (toastId.current += 1);
      setToasts((current) => [...current, { id, tone, text }]);
      toastTimers.current.set(
        id,
        setTimeout(() => dismissToast(id), 4500),
      );
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    let alive = true;

    const load = async (): Promise<void> => {
      try {
        const response = await fetch('/api/stream/session', {
          cache: 'no-store',
        });
        const next = response.ok
          ? ((await response.json()) as StreamSession)
          : { role: null, name: '' };
        if (alive) setSession(next);
      } catch {
        if (alive) setSession({ role: null, name: '' });
      } finally {
        if (alive) setLoading(false);
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, []);

  const signOut = async (): Promise<void> => {
    try {
      await fetch('/api/stream/logout', {
        method: 'POST',
        cache: 'no-store',
      });
    } catch {
      // Reloading still clears the page state.
    }
    window.location.href = '/';
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl">
        <p className="text-sm text-base-content/50">Opening the studio…</p>
      </div>
    );
  }

  if (!session?.role) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <section className="rounded-[var(--radius-box)] bg-panel p-7 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-[var(--radius-field)] bg-primary-soft text-primary">
            <FaMagic className="h-5 w-5" />
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-base-content">
            Content studio
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-base-content/60">
            Make videos and images for your socials, and run the live stream,
            from one place.
          </p>

          <a
            href="/api/stream/login"
            data-discord-login="/api/stream/login"
            className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-content"
          >
            Sign in with Discord
          </a>
          <p className="mt-4 text-[11px] leading-relaxed text-base-content/40">
            Only the site owner can use the content tools. An invite link opens
            the live stream control room and signs you in automatically.
          </p>
        </section>

        <Toasts items={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  const isOwner = session.role === 'owner';

  return (
    <motion.div
      variants={fadeUp}
      initial={reduce ? false : 'hidden'}
      animate="show"
      className="mx-auto max-w-6xl space-y-6"
    >
      <header className="rounded-[var(--radius-box)] bg-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[var(--radius-field)] bg-primary-soft text-primary">
              <FaMagic className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-base-content sm:text-2xl">
                Content studio
              </h1>
              <p className="mt-0.5 truncate text-xs text-base-content/50">
                {session.name || 'Signed in'} · {ROLE_LABELS[session.role]}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Studio sections"
              className="flex items-center gap-1 rounded-full bg-field p-1"
            >
              {TABS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-primary text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    {item.id === 'live' ? (
                      <FaBroadcastTower className="h-3 w-3" />
                    ) : null}
                    {item.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex h-9 items-center gap-2 rounded-full bg-field px-3.5 text-xs font-medium text-base-content/60 transition-colors hover:text-base-content"
            >
              <FaSignOutAlt className="h-3 w-3" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      {tab === 'create' ? (
        isOwner ? (
          <IntroVideoTool notify={notify} />
        ) : (
          <section className="rounded-[var(--radius-box)] bg-panel p-7 text-center">
            <h2 className="text-lg font-semibold tracking-[-0.02em] text-base-content">
              The content tools are for the site owner
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-base-content/55">
              Sign in with the owner account to make videos and images. You can
              still run the stream control room from the Live stream tab.
            </p>
            <button
              type="button"
              onClick={() => setTab('live')}
              className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content"
            >
              <FaBroadcastTower className="h-3.5 w-3.5" />
              Open live stream
            </button>
          </section>
        )
      ) : (
        <StudioPage />
      )}

      <Toasts items={toasts} onDismiss={dismissToast} />
    </motion.div>
  );
};

export default ContentStudioPage;
