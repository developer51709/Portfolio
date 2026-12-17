import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Variants,
} from 'motion/react';
import { FaBell, FaBolt, FaHeart, FaStar, FaUserPlus } from 'react-icons/fa';
import type { IconType } from 'react-icons';
import { sceneEase, softSpring, spring } from '../../utils/motion';
import SiteBackground from '../site-background';

/**
 * The stream overlays: the alert box, the donation goal, the subathon clock,
 * the starting and break screens, and the scene overlay that switches between
 * them as the studio changes scene.
 *
 * They are ordinary pages with the site's palette, added to OBS as a browser
 * source. The page is transparent (the `overlay-page` class on `body` removes
 * the site background), the widgets are opaque panels, and nothing takes the
 * mouse. The server holds the numbers, so every overlay shows the same state;
 * a poll every two seconds is quick enough for an alert to appear while the
 * streamer is still reading the donation.
 */

type OverlayKind =
  'alerts' | 'goal' | 'subathon' | 'starting' | 'brb' | 'scene';

type Scene = 'starting' | 'live' | 'brb';

type EventKind = 'donation' | 'sub' | 'follow' | 'cheer' | 'test';

interface TwitchEvent {
  id: number;
  kind: EventKind;
  name: string;
  amount: number;
  message: string;
  seconds: number;
  at: string;
}

export interface TwitchState {
  channel: string;
  goal: {
    enabled: boolean;
    title: string;
    target: number;
    raised: number;
    percent: number;
  };
  subathon: {
    enabled: boolean;
    endsAt: string;
    remainingMs: number;
    bonusSeconds: number;
  };
  events: TwitchEvent[];
  screens: {
    starting: { title: string; message: string; startsAt: string };
    brb: { title: string; message: string };
  };
  now: string;
}

const POLL_MS = 2_000;
/** How long one alert stays on screen before the next one. */
const ALERT_MS = 6_000;

const money = (value: number): string =>
  `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** `+5 min`, `+1 h 5 min`, `+30 s`; the time an event added to the clock. */
const addedTime = (seconds: number): string => {
  if (seconds <= 0) return '';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return `+${hours} h ${minutes} min`;
  if (minutes > 0) return `+${minutes} min`;
  return `+${rest} s`;
};

/** `H:MM:SS`, or `MM:SS` under an hour. */
const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
};

/** The newest snapshot, kept through a failed poll. */
function useTwitchState(): TwitchState | null {
  const [state, setState] = useState<TwitchState | null>(null);

  useEffect(() => {
    let alive = true;

    const load = async (): Promise<void> => {
      try {
        const response = await fetch('/api/twitch/state', {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = (await response.json()) as TwitchState;
        if (alive) setState(data);
      } catch {
        // Keep the last snapshot: a dropped poll must not blank the overlay.
      }
    };

    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  return state;
}

/** The line under the name, per kind of event. */
const alertDetail = (event: TwitchEvent): string => {
  switch (event.kind) {
    case 'donation':
      return money(event.amount);
    case 'sub':
      return addedTime(event.seconds) || 'New sub';
    case 'follow':
      return 'New follower';
    case 'cheer':
      return addedTime(event.seconds) || 'Cheer';
    default:
      return 'Test alert';
  }
};

const alertKicker = (event: TwitchEvent): string => {
  switch (event.kind) {
    case 'donation':
      return 'Donation';
    case 'sub':
      return 'Sub';
    case 'follow':
      return 'Follow';
    case 'cheer':
      return 'Cheer';
    default:
      return 'Overlay';
  }
};

const ALERT_ICONS: Record<string, IconType> = {
  donation: FaHeart,
  sub: FaStar,
  follow: FaUserPlus,
  cheer: FaBolt,
  test: FaBell,
};

const ALERT_ACCENTS: Record<string, string> = {
  donation: 'var(--color-error)',
  sub: 'var(--color-accent)',
  follow: 'var(--color-primary)',
  cheer: 'var(--color-warning)',
  test: 'var(--color-info)',
};

const alertIcon = (kind: EventKind): IconType => ALERT_ICONS[kind] ?? FaBell;
const alertAccent = (kind: EventKind): string =>
  ALERT_ACCENTS[kind] ?? 'var(--color-info)';

/** Fixed burst around the alert card; seeded by index so each alert matches. */
const ALERT_CONFETTI = Array.from({ length: 14 }, (_, index) => {
  const angle = (index / 14) * Math.PI * 2 + ((index * 37) % 11) * 0.035;
  const distance = 175 + ((index * 53) % 125);
  return {
    dx: Math.round(Math.cos(angle) * distance),
    dy: Math.round(Math.sin(angle) * distance * 0.66 + 30),
    rotate: (index % 2 === 0 ? 1 : -1) * (70 + (index % 5) * 24),
    size: 5 + (index % 4) * 2,
    round: index % 3 === 0,
    delay: 0.04 + (index % 4) * 0.015,
  };
});

export const AlertBox = ({ state }: { state: TwitchState | null }) => {
  const reduce = useReducedMotion();
  /** The newest id already on screen; set on the first load, so nothing replays. */
  const seen = useRef<number | null>(null);
  const [queue, setQueue] = useState<TwitchEvent[]>([]);
  const [current, setCurrent] = useState<TwitchEvent | null>(null);

  useEffect(() => {
    if (!state) return;
    const newest = state.events.reduce(
      (max, event) => Math.max(max, event.id),
      0,
    );

    if (seen.current === null) {
      seen.current = newest;
      return;
    }
    if (newest <= seen.current) return;

    const fresh = state.events
      .filter((event) => event.id > (seen.current ?? 0))
      .sort((a, b) => a.id - b.id);
    seen.current = newest;
    setQueue((pending) => [...pending, ...fresh]);
  }, [state]);

  // One alert at a time, so two donations in a row both get read.
  useEffect(() => {
    if (current || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    setCurrent(next ?? null);
  }, [queue, current]);

  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => setCurrent(null), ALERT_MS);
    return () => window.clearTimeout(timer);
  }, [current]);

  const cardVariants: Variants = reduce
    ? {
        hidden: { opacity: 0 },
        show: { opacity: 1, transition: { duration: 0.15 } },
        exit: { opacity: 0, transition: { duration: 0.12 } },
      }
    : {
        hidden: { opacity: 0, y: 40, scale: 0.84, rotate: -1.5 },
        show: {
          opacity: 1,
          y: 0,
          scale: 1,
          rotate: 0,
          transition: {
            ...softSpring,
            staggerChildren: 0.055,
            delayChildren: 0.08,
          },
        },
        exit: {
          opacity: 0,
          y: -28,
          scale: 0.92,
          transition: { duration: 0.32, ease: sceneEase },
        },
      };

  const itemVariants: Variants = reduce
    ? {
        hidden: { opacity: 0 },
        show: { opacity: 1, transition: { duration: 0.15 } },
        exit: { opacity: 0, transition: { duration: 0.1 } },
      }
    : {
        hidden: { opacity: 0, y: 14, scale: 0.94 },
        show: { opacity: 1, y: 0, scale: 1, transition: spring },
        exit: { opacity: 0, y: -8, transition: { duration: 0.16 } },
      };

  const medallionVariants: Variants = reduce
    ? {
        hidden: { opacity: 0 },
        show: { opacity: 1, transition: { duration: 0.15 } },
        exit: { opacity: 0, transition: { duration: 0.1 } },
      }
    : {
        hidden: { opacity: 0, scale: 0.35, rotate: -22 },
        show: {
          opacity: 1,
          scale: 1,
          rotate: 0,
          transition: {
            type: 'spring',
            stiffness: 440,
            damping: 19,
            mass: 0.8,
          },
        },
        exit: { opacity: 0, scale: 0.8, transition: { duration: 0.14 } },
      };

  const currentIcon = current ? alertIcon(current.kind) : FaBell;
  const currentAccent = current ? alertAccent(current.kind) : undefined;
  const Icon = currentIcon;
  const accentStyle = currentAccent
    ? ({ '--alert-accent': currentAccent } as CSSProperties)
    : undefined;

  return (
    <div aria-live="polite" className="grid w-full place-items-center">
      <AnimatePresence mode="wait">
        {current ? (
          <motion.div
            key={current.id}
            variants={cardVariants}
            initial="hidden"
            animate="show"
            exit="exit"
            className="relative isolate w-[600px] max-w-full"
            style={accentStyle}
          >
            {!reduce ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -z-10"
              >
                {ALERT_CONFETTI.map((piece, index) => (
                  <motion.span
                    key={index}
                    className="absolute left-1/2 top-1/2 block"
                    style={{
                      width: piece.size,
                      height: piece.round
                        ? piece.size
                        : Math.round(piece.size * 1.8),
                      marginLeft: -piece.size / 2,
                      marginTop: -(piece.size * 0.9),
                      borderRadius: piece.round ? 999 : 2,
                      backgroundColor:
                        index % 3 === 0
                          ? 'var(--color-base-content)'
                          : index % 3 === 1
                            ? 'var(--alert-accent)'
                            : `color-mix(in srgb, var(--alert-accent) 45%, var(--color-base-content))`,
                    }}
                    initial={{ opacity: 0, x: 0, y: 0, scale: 0 }}
                    animate={{
                      opacity: [0, 0.9, 0],
                      x: piece.dx,
                      y: piece.dy,
                      scale: [0.4, 1, 0.2],
                      rotate: piece.rotate,
                    }}
                    transition={{
                      duration: 1.15,
                      delay: piece.delay,
                      ease: sceneEase,
                    }}
                  />
                ))}
              </div>
            ) : null}

            <motion.div
              aria-hidden="true"
              variants={itemVariants}
              className="pointer-events-none absolute -inset-10 -z-10 rounded-[56px]"
              style={{
                background:
                  'radial-gradient(closest-side, color-mix(in srgb, var(--alert-accent) 30%, transparent), transparent)',
              }}
            />

            <div
              className="relative overflow-hidden rounded-[32px] bg-panel px-8 pb-9 pt-8 text-center"
              style={{
                border:
                  '1px solid color-mix(in srgb, var(--alert-accent) 32%, var(--color-line))',
                boxShadow: '0 30px 80px -30px rgba(0, 0, 0, 0.85)',
              }}
            >
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-1.5"
                style={{
                  background:
                    'linear-gradient(90deg, transparent, var(--alert-accent), transparent)',
                }}
              />
              <div
                aria-hidden="true"
                className="absolute -right-20 -top-20 h-52 w-52 rounded-full opacity-[0.13]"
                style={{ backgroundColor: 'var(--alert-accent)' }}
              />

              <motion.div
                variants={itemVariants}
                className="flex justify-center"
              >
                <span
                  className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.2em]"
                  style={{
                    color: 'var(--alert-accent)',
                    backgroundColor:
                      'color-mix(in srgb, var(--alert-accent) 14%, var(--color-panel))',
                    boxShadow:
                      'inset 0 0 0 1px color-mix(in srgb, var(--alert-accent) 38%, transparent)',
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--alert-accent)' }}
                  />
                  {alertKicker(current)}
                </span>
              </motion.div>

              <motion.div
                variants={medallionVariants}
                className="mx-auto mt-5 grid h-[76px] w-[76px] place-items-center rounded-[26px]"
                style={{
                  backgroundColor:
                    'color-mix(in srgb, var(--alert-accent) 16%, var(--color-panel))',
                  boxShadow:
                    'inset 0 0 0 1px color-mix(in srgb, var(--alert-accent) 45%, transparent), 0 14px 34px -16px var(--alert-accent)',
                }}
              >
                <Icon
                  className="h-8 w-8"
                  style={{ color: 'var(--alert-accent)' }}
                />
              </motion.div>

              <motion.p
                variants={itemVariants}
                className="mt-4 text-[21px] font-medium leading-tight text-base-content/70"
              >
                {current.name || 'Anonymous'}
              </motion.p>

              <motion.p
                variants={itemVariants}
                className="mt-1.5 text-[46px] font-extrabold leading-none tracking-[-0.03em] tabular-nums text-base-content"
              >
                {alertDetail(current)}
              </motion.p>

              {current.message ? (
                <motion.p
                  variants={itemVariants}
                  className="mx-auto mt-4 max-w-[460px] rounded-2xl bg-field px-4 py-3 text-[18px] leading-snug text-base-content/75"
                >
                  {current.message}
                </motion.p>
              ) : null}

              <div
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-1 bg-field"
              >
                <motion.div
                  className="h-full origin-left"
                  style={{ backgroundColor: 'var(--alert-accent)' }}
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={
                    reduce
                      ? { duration: 0 }
                      : { duration: ALERT_MS / 1000, ease: 'linear' }
                  }
                />
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
};

export const GoalBar = ({ state }: { state: TwitchState | null }) => {
  const reduce = useReducedMotion();
  const goal = state?.goal;
  if (!state || !goal || !goal.enabled || goal.target <= 0) return null;

  const percent = Math.min(100, Math.max(0, (goal.raised / goal.target) * 100));

  return (
    <div className="w-[640px] max-w-full rounded-[var(--radius-box)] bg-panel p-6">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/45">
          Donation goal
        </span>
        <span className="text-sm tabular-nums text-base-content/50">
          {Math.round(percent)}%
        </span>
      </div>

      <p className="mt-2 text-2xl font-semibold leading-tight text-base-content">
        {goal.title || 'Stream goal'}
      </p>

      <div className="mt-4 h-4 overflow-hidden rounded-full bg-field">
        <motion.div
          className="h-full rounded-full bg-primary"
          initial={false}
          animate={{ width: `${percent}%` }}
          transition={reduce ? { duration: 0 } : softSpring}
        />
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-4 text-sm tabular-nums">
        <span className="font-medium text-base-content">
          {money(goal.raised)}
        </span>
        <span className="text-base-content/50">of {money(goal.target)}</span>
      </div>
    </div>
  );
};

export const SubathonClock = ({ state }: { state: TwitchState | null }) => {
  const [remaining, setRemaining] = useState(0);

  // The server is the clock; the local tick keeps the seconds moving between
  // polls without asking for the state every second.
  useEffect(() => {
    if (!state) return;
    setRemaining(state.subathon.remainingMs);
  }, [state]);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRemaining((value) => Math.max(0, value - 1_000)),
      1_000,
    );
    return () => window.clearInterval(timer);
  }, []);

  if (!state || !state.subathon.enabled) return null;

  return (
    <div className="w-[520px] max-w-full rounded-[var(--radius-box)] bg-panel p-7 text-center">
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/45">
        Subathon
      </p>
      <p className="mt-2 text-6xl font-bold tabular-nums leading-none text-base-content">
        {remaining > 0 ? clock(remaining) : "Time's up"}
      </p>
      <p className="mt-3 text-sm text-base-content/50">
        {state.channel ? `twitch.tv/${state.channel}` : 'Stream clock'}
      </p>
    </div>
  );
};

/**
 * The full-frame cover the viewers see between scenes. It fills the whole
 * 1920 x 1080 frame with the site background, so the stream keeps the site's
 * look instead of showing a small panel over the desktop.
 */
const ScreenShell = ({
  eyebrow,
  title,
  message,
  footer,
  children,
}: {
  eyebrow: string;
  title: string;
  message?: string;
  footer?: string;
  children?: ReactNode;
}) => (
  <div className="absolute inset-0 overflow-hidden bg-base-100">
    <SiteBackground absolute />
    <div className="relative z-10 flex h-full flex-col items-center justify-center px-24 text-center">
      <span className="rounded-full bg-primary-soft px-5 py-2 text-[15px] font-semibold uppercase tracking-[0.22em] text-primary">
        {eyebrow}
      </span>
      <p className="mt-10 max-w-[1400px] text-[96px] font-bold leading-[1.05] tracking-[-0.03em] text-base-content">
        {title}
      </p>
      {message ? (
        <p className="mt-8 max-w-[1100px] text-[32px] leading-relaxed text-base-content/65">
          {message}
        </p>
      ) : null}
      {children}
      {footer ? (
        <p className="absolute bottom-16 text-[20px] font-medium text-base-content/40">
          {footer}
        </p>
      ) : null}
    </div>
  </div>
);

/**
 * The starting soon screen: the title, the note and the time left until the
 * start time the owner set. Without a start time it shows the title alone.
 */
export const StartingScreen = ({ state }: { state: TwitchState | null }) => {
  const [left, setLeft] = useState<number | null>(null);
  const startsAt = state?.screens?.starting?.startsAt ?? '';

  useEffect(() => {
    if (!startsAt) {
      setLeft(null);
      return;
    }
    const target = new Date(startsAt).getTime();
    if (Number.isNaN(target)) {
      setLeft(null);
      return;
    }
    const tick = () => setLeft(Math.max(0, target - Date.now()));
    tick();
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [startsAt]);

  const screen = state?.screens?.starting;

  return (
    <ScreenShell
      eyebrow="Stream"
      title={screen?.title || 'Starting soon'}
      message={screen?.message}
      footer={state?.channel ? `twitch.tv/${state.channel}` : undefined}
    >
      {left !== null ? (
        <p className="mt-12 text-[56px] font-semibold tabular-nums text-base-content">
          {left > 0 ? `Starts in ${clock(left)}` : 'Starting now'}
        </p>
      ) : null}
    </ScreenShell>
  );
};

/** The break screen: its own title and note, with nothing counting down. */
export const BrbScreen = ({ state }: { state: TwitchState | null }) => {
  const screen = state?.screens?.brb;

  return (
    <ScreenShell
      eyebrow="Break"
      title={screen?.title || 'Back in a moment'}
      message={screen?.message}
      footer={state?.channel ? `twitch.tv/${state.channel}` : undefined}
    />
  );
};

/**
 * The overlays the studio can switch off. The cover screens are not here: the
 * stream scene alone decides when they draw.
 */
type OverlayId = 'alerts' | 'goal' | 'subathon';
type OverlayFlags = Partial<Record<OverlayId, boolean>>;

interface SceneSnapshot {
  scene: Scene | null;
  overlays: OverlayFlags;
}

/** The scene and the switches the studio chose; one poll serves both. */
function useSceneState(): SceneSnapshot {
  const [snapshot, setSnapshot] = useState<SceneSnapshot>({
    scene: null,
    overlays: {},
  });

  useEffect(() => {
    let alive = true;

    const load = async (): Promise<void> => {
      try {
        const response = await fetch('/api/stream/state', {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = (await response.json()) as {
          scene?: string;
          overlays?: OverlayFlags;
        };
        if (!alive) return;
        setSnapshot((current) => ({
          scene:
            data.scene === 'starting' ||
            data.scene === 'live' ||
            data.scene === 'brb'
              ? data.scene
              : current.scene,
          overlays: data.overlays ?? current.overlays,
        }));
      } catch {
        // Keep the last snapshot; a dropped poll must not flash a cover.
      }
    };

    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  return snapshot;
}

/**
 * The scene cover, animated. A cover settles in over the stream with a soft
 * fade and a slight scale, and fades away when the scene goes live. Moving
 * straight from one cover to the other crossfades, so there is never a hard
 * cut.
 */
const SceneOverlay = ({
  state,
  scene,
}: {
  state: TwitchState | null;
  scene: Scene | null;
}) => {
  const reduce = useReducedMotion();
  const cover = scene === 'starting' || scene === 'brb' ? scene : null;
  const enter = { duration: reduce ? 0 : 0.65, ease: sceneEase };
  const leave = { duration: reduce ? 0 : 0.45, ease: sceneEase };

  return (
    <AnimatePresence>
      {cover ? (
        <motion.div
          key={cover}
          className="absolute inset-0"
          initial={reduce ? false : { opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1, transition: enter }}
          exit={{ opacity: 0, scale: 1.02, transition: leave }}
        >
          {cover === 'starting' ? (
            <StartingScreen state={state} />
          ) : (
            <BrbScreen state={state} />
          )}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
};

/**
 * Mounts an overlay with an entrance and an exit. The studio switch changes
 * `show`, so a source leaves the picture with a slide and settle instead of a
 * hard cut, and comes back the same way.
 */
export const OverlayMount = ({
  show,
  className,
  children,
}: {
  show: boolean;
  className?: string;
  children: ReactNode;
}) => {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <motion.div
          key="overlay"
          className={`grid place-items-center ${className ?? ''}`}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.95 }}
          animate={{
            opacity: 1,
            y: 0,
            scale: 1,
            transition: reduce ? { duration: 0.15 } : softSpring,
          }}
          exit={
            reduce
              ? { opacity: 0, transition: { duration: 0.12 } }
              : {
                  opacity: 0,
                  y: -14,
                  scale: 0.96,
                  transition: { duration: 0.28, ease: sceneEase },
                }
          }
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
};

const OverlayPage = ({ kind }: { kind: OverlayKind }) => {
  const state = useTwitchState();
  const { scene, overlays } = useSceneState();
  /** A switch that was never set counts as on. */
  const on = (id: OverlayId): boolean => overlays[id] !== false;
  const goalOn =
    on('goal') &&
    Boolean(state?.goal?.enabled) &&
    (state?.goal.target ?? 0) > 0;
  const subathonOn = on('subathon') && Boolean(state?.subathon?.enabled);

  // The page must be see-through for OBS. The class removes the site fill on
  // both elements: the canvas takes its colour from the root element, so the
  // body alone would still paint a dark page behind the widgets.
  useEffect(() => {
    document.documentElement.classList.add('overlay-page');
    document.body.classList.add('overlay-page');
    return () => {
      document.documentElement.classList.remove('overlay-page');
      document.body.classList.remove('overlay-page');
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 grid place-items-center p-8">
      <OverlayMount show={kind === 'alerts' && on('alerts')} className="w-full">
        <AlertBox state={state} />
      </OverlayMount>
      <OverlayMount show={kind === 'goal' && goalOn} className="w-full">
        <GoalBar state={state} />
      </OverlayMount>
      <OverlayMount show={kind === 'subathon' && subathonOn} className="w-full">
        <SubathonClock state={state} />
      </OverlayMount>
      {kind === 'starting' && <StartingScreen state={state} />}
      {kind === 'brb' && <BrbScreen state={state} />}
      {kind === 'scene' && <SceneOverlay state={state} scene={scene} />}
    </div>
  );
};

export default OverlayPage;
