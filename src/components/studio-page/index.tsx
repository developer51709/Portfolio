import {
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  FaBan,
  FaBell,
  FaBroadcastTower,
  FaCheck,
  FaClipboard,
  FaClock,
  FaCog,
  FaComment,
  FaDesktop,
  FaKey,
  FaMicrophone,
  FaMicrophoneSlash,
  FaPlay,
  FaSignOutAlt,
  FaStop,
  FaTag,
  FaTrash,
  FaUserFriends,
  FaVideo,
  FaVideoSlash,
} from 'react-icons/fa';
import { fadeUp, press, sceneEase, spring } from '../../utils/motion';
import { waitForConnection, waitForIce } from '../../utils/stream-rtc';
import { Sheet, Toasts, Toggle, type ToastItem } from '../admin-page/ui';
import {
  AlertBox,
  BrbScreen,
  ChatOverlay,
  GoalBar,
  OverlayMount,
  StartingScreen,
  SubathonClock,
  type TwitchState,
} from '../overlay-page';

type Role = 'owner' | 'producer' | 'overlay';
type Scene = 'starting' | 'live' | 'brb';
type InviteRole = 'producer' | 'overlay';
type Composer = 'announce' | 'title';

interface StreamSession {
  role: Role | null;
  name: string;
}

type OverlayId = 'alerts' | 'goal' | 'subathon' | 'chat' | 'starting' | 'brb';
/** The overlays the studio can switch off. The covers follow the scene. */
type ToggleOverlayId = 'alerts' | 'goal' | 'subathon' | 'chat';

interface StreamState {
  live: boolean;
  scene: Scene;
  startedAt: string | null;
  /** Which overlays draw. A missing key means on. */
  overlays?: Record<OverlayId, boolean>;
}

interface Invite {
  id: string;
  role: InviteRole;
  label: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedBy: string;
}

interface KeyInfo {
  configured: boolean;
  hint: string;
}

/** The server-side broadcast: the headless page that holds the Twitch link. */
interface BroadcastInfo {
  active: boolean;
  publishing: boolean;
  source: boolean;
  startedAt: string | null;
  error: string;
}

/** What `/api/twitch/live` sends: the channel's own view of the stream. */
interface TwitchLive {
  connected: boolean;
  live: boolean;
  channel: string;
  title: string;
  game: string;
  viewers: number;
  startedAt: string | null;
}

/** One line of Twitch chat, as the server's IRC bridge saw it. */
interface ChatMessage {
  seq: number;
  id: string;
  user: string;
  name: string;
  text: string;
  color: string;
  at: string;
  mod: boolean;
  sub: boolean;
  broadcaster: boolean;
}

interface ChatPayload {
  connected: boolean;
  channel: string;
  error: string;
  messages: ChatMessage[];
}

const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  producer: 'Producer',
  overlay: 'Overlay crew',
};

const SCENE_OPTIONS: Array<{ id: Scene; label: string }> = [
  { id: 'starting', label: 'Starting soon' },
  { id: 'live', label: 'Live' },
  { id: 'brb', label: 'Be right back' },
];

/** The overlays the studio manages, with the OBS link each one uses. */
const OVERLAY_ITEMS: Array<{
  id: OverlayId;
  label: string;
  hint: string;
  path: string;
  /** False for the cover screens: only the stream scene shows or hides them. */
  toggleable: boolean;
}> = [
  {
    id: 'alerts',
    label: 'Alert box',
    hint: 'Donations, subs, follows and cheers.',
    path: '/overlay/alerts',
    toggleable: true,
  },
  {
    id: 'goal',
    label: 'Donation goal',
    hint: 'The bar, the amount raised and the target.',
    path: '/overlay/goal',
    toggleable: true,
  },
  {
    id: 'subathon',
    label: 'Subathon clock',
    hint: 'The time left, counting down live.',
    path: '/overlay/subathon',
    toggleable: true,
  },
  {
    id: 'chat',
    label: 'Chat corner',
    hint: 'Twitch chat in the top left corner of the stream.',
    path: '/overlay/chat',
    toggleable: true,
  },
  {
    id: 'starting',
    label: 'Starting soon screen',
    hint: 'The cover shown while the scene is set to Starting soon.',
    path: '/overlay/starting',
    toggleable: false,
  },
  {
    id: 'brb',
    label: 'Break screen',
    hint: 'The cover shown while the scene is set to Be right back.',
    path: '/overlay/brb',
    toggleable: false,
  },
];

const CHAT_POLL_MS = 2_500;
const LIVE_POLL_MS = 15_000;
const MAX_CHAT = 200;
const CHAT_LIMIT = 500;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong';

/** JSON call with the error message the server sent. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    cache: 'no-store',
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  const data = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok) {
    throw new Error(data?.error ?? `Request failed (${response.status})`);
  }
  return data as unknown as T;
}

/** `H:MM:SS` for the live timer. */
const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${hours}:${pad(minutes)}:${pad(seconds)}`;
};

/** How one invite row reads: unused, used or expired. */
const inviteDetail = (invite: Invite): string => {
  if (invite.usedAt) return `Used by ${invite.usedBy || 'a collaborator'}`;
  if (new Date(invite.expiresAt).getTime() <= Date.now()) return 'Expired';
  return `Expires ${new Date(invite.expiresAt).toLocaleString()}`;
};

/** Small round control under the preview: icon, label and its own state. */
const Control = ({
  label,
  icon,
  onClick,
  active = true,
  disabled = false,
  tone = 'field',
  title,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  /** False draws the control in its "off" look, e.g. a muted microphone. */
  active?: boolean;
  disabled?: boolean;
  tone?: 'field' | 'danger';
  title?: string;
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-pressed={active}
    title={title ?? label}
    whileTap={disabled ? undefined : press}
    transition={spring}
    className={`inline-flex h-10 items-center gap-2 rounded-full px-4 text-xs font-semibold transition-colors disabled:opacity-40 ${
      tone === 'danger'
        ? 'bg-error text-error-content'
        : active
          ? 'bg-primary text-primary-content'
          : 'bg-field text-base-content/55 ring-1 ring-inset ring-line hover:text-base-content'
    }`}
  >
    {icon}
    {label}
  </motion.button>
);

/** `2026-12-15T20:30` in local time, for a datetime-local input. */
const toLocalInput = (iso: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const overlayInputClass =
  'w-full rounded-[14px] border-0 bg-field px-3.5 py-2.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary';

const OverlayField = ({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) => (
  <label className="grid gap-1.5">
    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-base-content/40">
      {label}
    </span>
    {children}
  </label>
);

/**
 * One overlay's settings, in the same sheet the admin pages use for the README
 * card. The values live in the site settings, so the admin console and the
 * studio change the same numbers.
 */
const OverlaySettingsSheet = ({
  id,
  state,
  copied,
  busy,
  onCopy,
  onClose,
  onSaved,
  onTestAlert,
}: {
  id: OverlayId;
  state: TwitchState | null;
  copied: string | null;
  busy: boolean;
  onCopy: (text: string, key: string) => void;
  onClose: () => void;
  onSaved: (next: TwitchState) => void;
  onTestAlert: () => void;
}) => {
  const item = OVERLAY_ITEMS.find((entry) => entry.id === id);
  const [draft, setDraft] = useState<Record<string, string>>(
    (): Record<string, string> => {
      switch (id) {
        case 'goal':
          return {
            title: state?.goal.title ?? '',
            target: state?.goal.target ? String(state.goal.target) : '',
          };
        case 'subathon':
          return { endsAt: toLocalInput(state?.subathon.endsAt ?? '') };
        case 'starting':
          return {
            title: state?.screens.starting.title ?? '',
            message: state?.screens.starting.message ?? '',
            startsAt: toLocalInput(state?.screens.starting.startsAt ?? ''),
          };
        case 'brb':
          return {
            title: state?.screens.brb.title ?? '',
            message: state?.screens.brb.message ?? '',
          };
        default:
          return {};
      }
    },
  );
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const set = (key: string, value: string): void =>
    setDraft((current) => ({ ...current, [key]: value }));

  const save = async (): Promise<void> => {
    setSaving(true);
    setProblem(null);
    try {
      const values: Record<string, unknown> = {};
      if (id === 'goal') {
        values.title = draft.title ?? '';
        values.target = Number(draft.target || 0);
      } else if (id === 'subathon') {
        values.endsAt = draft.endsAt
          ? new Date(draft.endsAt).toISOString()
          : '';
      } else if (id === 'starting') {
        values.title = draft.title ?? '';
        values.message = draft.message ?? '';
        values.startsAt = draft.startsAt
          ? new Date(draft.startsAt).toISOString()
          : '';
      } else if (id === 'brb') {
        values.title = draft.title ?? '';
        values.message = draft.message ?? '';
      }
      const next = await request<TwitchState>('/api/stream/overlay-settings', {
        method: 'POST',
        body: JSON.stringify({ id, values }),
      });
      onSaved(next);
      onClose();
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const url = `${window.location.origin}${item?.path ?? ''}`;

  return (
    <Sheet title={item?.label ?? 'Overlay'} onClose={onClose}>
      <p className="text-[13px] leading-relaxed text-base-content/50">
        {item?.hint}
      </p>

      {id === 'alerts' ? (
        <div className="grid gap-3">
          <p className="text-[13px] leading-relaxed text-base-content/50">
            Alerts appear when a donation, sub, follow or cheer arrives. Send
            one to check how it looks.
          </p>
          <button
            type="button"
            onClick={onTestAlert}
            disabled={busy}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-content disabled:opacity-50"
          >
            <FaBell className="h-3 w-3" />
            Send a test alert
          </button>
        </div>
      ) : null}

      {id === 'chat' ? (
        <p className="text-[13px] leading-relaxed text-base-content/50">
          The latest Twitch messages draw in the top left corner while you are
          live. Send a message in the chat panel to see it appear.
        </p>
      ) : null}

      {id === 'goal' ? (
        <div className="grid gap-3">
          <OverlayField label="Title">
            <input
              value={draft.title ?? ''}
              onChange={(event) => set('title', event.target.value)}
              maxLength={60}
              placeholder="Donation goal"
              className={overlayInputClass}
            />
          </OverlayField>
          <OverlayField label="Target in dollars">
            <input
              value={draft.target ?? ''}
              onChange={(event) => set('target', event.target.value)}
              inputMode="decimal"
              placeholder="100"
              className={overlayInputClass}
            />
          </OverlayField>
        </div>
      ) : null}

      {id === 'subathon' ? (
        <OverlayField label="Ends at">
          <input
            type="datetime-local"
            value={draft.endsAt ?? ''}
            onChange={(event) => set('endsAt', event.target.value)}
            className={overlayInputClass}
          />
        </OverlayField>
      ) : null}

      {id === 'starting' ? (
        <div className="grid gap-3">
          <OverlayField label="Title">
            <input
              value={draft.title ?? ''}
              onChange={(event) => set('title', event.target.value)}
              maxLength={60}
              placeholder="Starting soon"
              className={overlayInputClass}
            />
          </OverlayField>
          <OverlayField label="Message">
            <input
              value={draft.message ?? ''}
              onChange={(event) => set('message', event.target.value)}
              maxLength={140}
              placeholder="A short note for the wait"
              className={overlayInputClass}
            />
          </OverlayField>
          <OverlayField label="Starts at">
            <input
              type="datetime-local"
              value={draft.startsAt ?? ''}
              onChange={(event) => set('startsAt', event.target.value)}
              className={overlayInputClass}
            />
          </OverlayField>
        </div>
      ) : null}

      {id === 'brb' ? (
        <div className="grid gap-3">
          <OverlayField label="Title">
            <input
              value={draft.title ?? ''}
              onChange={(event) => set('title', event.target.value)}
              maxLength={60}
              placeholder="Back in a moment"
              className={overlayInputClass}
            />
          </OverlayField>
          <OverlayField label="Message">
            <input
              value={draft.message ?? ''}
              onChange={(event) => set('message', event.target.value)}
              maxLength={140}
              placeholder="A short note for the break"
              className={overlayInputClass}
            />
          </OverlayField>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onCopy(url, id)}
          className="inline-flex h-10 items-center gap-2 rounded-full bg-field px-4 text-xs font-semibold text-base-content/65 transition-colors hover:text-base-content"
        >
          {copied === id ? (
            <FaCheck className="h-3 w-3 text-success" />
          ) : (
            <FaClipboard className="h-3 w-3" />
          )}
          Copy OBS link
        </button>
        {id !== 'alerts' && id !== 'chat' ? (
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        ) : null}
      </div>

      {problem ? (
        <p className="text-[12px] leading-relaxed text-error">{problem}</p>
      ) : null}
    </Sheet>
  );
};

/**
 * The stream studio: one control room for a live show.
 *
 * The preview, the microphone and the camera controls act on the local capture
 * that is sent to Twitch over WHIP through `/api/stream/whip`, so the stream
 * key stays on the server. Switching the scene changes what `/overlay/scene`
 * draws on every device. Chat and moderation go through the server, which holds
 * the Twitch token and its IRC connection.
 */
const StudioPage = () => {
  const reduce = useReducedMotion();
  const [session, setSession] = useState<StreamSession | null>(null);
  const [state, setState] = useState<StreamState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [settingsFor, setSettingsFor] = useState<OverlayId | null>(null);

  const [keyDraft, setKeyDraft] = useState('');
  const [keyInfo, setKeyInfo] = useState<KeyInfo>({
    configured: false,
    hint: '',
  });

  // Start on a source the browser can actually open; an embedded preview
  // usually has no screen capture, and some browsers have no camera either.
  const [source, setSource] = useState<'screen' | 'camera'>(() =>
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function'
      ? 'screen'
      : 'camera',
  );
  const [media, setMedia] = useState<MediaStream | null>(null);
  /** The kind of capture currently held locally; the picker is for the next. */
  const [capturedSource, setCapturedSource] = useState<
    'screen' | 'camera' | null
  >(null);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(false);
  const [liveInfo, setLiveInfo] = useState<TwitchLive | null>(null);

  const [invites, setInvites] = useState<Invite[]>([]);
  const [inviteRole, setInviteRole] = useState<InviteRole>('producer');
  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteHours, setInviteHours] = useState('24');
  const [inviteUrl, setInviteUrl] = useState('');

  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatConnected, setChatConnected] = useState(false);
  const [chatProblem, setChatProblem] = useState('');
  const [chatChannel, setChatChannel] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [chatOpen, setChatOpen] = useState(true);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [composerText, setComposerText] = useState('');

  /** The server-side broadcast's status; null until the first poll. */
  const [broadcast, setBroadcast] = useState<BroadcastInfo | null>(null);
  /** True while this tab's capture is part of the broadcast. */
  const [attached, setAttached] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  /** What the overlays draw, so the preview matches the viewers' screen. */
  const [overlayState, setOverlayState] = useState<TwitchState | null>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const mediaRef = useRef<MediaStream | null>(null);
  /** The link that sends this tab's capture to the server-side broadcast. */
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoSenderRef = useRef<RTCRtpSender | null>(null);
  /** True from a pagehide until the page is shown again. */
  const leavingRef = useRef(false);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioTrackRef = useRef<MediaStreamTrack | null>(null);
  const stopRef = useRef<() => Promise<void>>(async () => undefined);
  const chatCursor = useRef(0);
  const chatChannelRef = useRef('');

  const toastId = useRef(0);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const role = session?.role ?? null;
  const canModerate = role === 'owner' || role === 'producer';
  const live = Boolean(state?.live);

  const devices =
    typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  /** An iframe without screen or camera permission hides both methods. */
  const embedded = typeof window !== 'undefined' && window.self !== window.top;
  const canShareScreen = typeof devices?.getDisplayMedia === 'function';
  const canUseCamera = typeof devices?.getUserMedia === 'function';
  const hasMicrophone = Boolean(media?.getAudioTracks().length);
  const cameraInStream = capturedSource === 'camera';

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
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

  // A message is a toast, not a card at the top. Clearing the state lets the
  // same sentence show again the next time it happens.
  useEffect(() => {
    if (!error) return;
    notify('error', error);
    setError(null);
  }, [error, notify]);

  useEffect(() => {
    if (!notice) return;
    notify('success', notice);
    setNotice(null);
  }, [notice, notify]);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  /** Accept an invite link, then load the session it minted. */
  useEffect(() => {
    let alive = true;

    const start = async (): Promise<void> => {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('invite');
      if (token) {
        try {
          await request(`/api/stream/invite/${encodeURIComponent(token)}`, {
            method: 'POST',
          });
          const url = new URL(window.location.href);
          url.searchParams.delete('invite');
          window.history.replaceState({}, '', url);
          if (alive) setNotice('Invite accepted. You are in the studio.');
        } catch (err) {
          if (alive) setError(errorText(err));
        }
      }

      try {
        const [nextSession, nextState] = await Promise.all([
          request<StreamSession>('/api/stream/session'),
          request<StreamState>('/api/stream/state'),
        ]);
        if (!alive) return;
        setSession(nextSession);
        setState(nextState);
      } catch (err) {
        if (alive) setError(errorText(err));
      } finally {
        if (alive) setLoading(false);
      }
    };

    void start();
    return () => {
      alive = false;
    };
  }, []);

  // The scene can change from another device, so follow the server.
  useEffect(() => {
    if (!role) return;
    const timer = window.setInterval(() => {
      void request<StreamState>('/api/stream/state')
        .then((next) => setState(next))
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [role]);

  // Twitch's own view: viewers, the live flag and the current title.
  useEffect(() => {
    if (!role) return;
    let alive = true;

    const load = async (): Promise<void> => {
      try {
        const next = await request<TwitchLive>('/api/twitch/live');
        if (alive) setLiveInfo(next);
      } catch {
        // Keep the last answer; the next poll tries again.
      }
    };

    void load();
    // Faster while the studio is live, so Twitch's own status catches up.
    const timer = window.setInterval(load, live ? 5_000 : LIVE_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [role, live]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  // The stream itself lives on the server: this tab only sends a capture to
  // it. Poll its status so the studio still reads "live" after a reload, and
  // refresh the shared scene once Twitch takes the stream.
  useEffect(() => {
    if (!role) return;
    let alive = true;
    let lastError = '';

    const load = async (): Promise<void> => {
      try {
        const next = await request<BroadcastInfo>('/api/stream/broadcast');
        if (!alive) return;
        setBroadcast(next);
        if (next.error && next.error !== lastError) {
          lastError = next.error;
          setError(next.error);
        }
        if (!next.active) setAttached(false);
        if (next.publishing) {
          const shared = await request<StreamState>('/api/stream/state').catch(
            () => null,
          );
          if (alive && shared) setState(shared);
        }
      } catch {
        // Keep the last answer; the next poll tries again.
      }
    };

    void load();
    const timer = window.setInterval(load, 2_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [role]);

  // The preview draws the same widgets as the OBS sources, so it needs the
  // same state. Two seconds is quick enough to see an alert arrive.
  useEffect(() => {
    if (!role) return;
    let alive = true;

    const load = async (): Promise<void> => {
      try {
        const response = await fetch('/api/twitch/state', {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = (await response.json()) as TwitchState;
        if (alive) setOverlayState(data);
      } catch {
        // Keep the last snapshot; the next poll tries again.
      }
    };

    void load();
    const timer = window.setInterval(load, 2_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [role]);

  // The overlay stage is a fixed 1920 x 1080 canvas, scaled to the preview box.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      setStageWidth(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [role]);

  useEffect(() => {
    if (role !== 'owner') return;
    void request<KeyInfo>('/api/stream/key')
      .then((next) => setKeyInfo(next))
      .catch(() => undefined);
    void request<{ invites: Invite[] }>('/api/stream/invites')
      .then((next) => setInvites(next.invites))
      .catch(() => undefined);
  }, [role]);

  // Chat is polled with a cursor, so a slow network never repeats messages.
  useEffect(() => {
    if (!role) return;
    let alive = true;

    const load = async (): Promise<void> => {
      try {
        const data = await request<ChatPayload>(
          `/api/stream/chat?after=${chatCursor.current}`,
        );
        if (!alive) return;

        if (data.channel && data.channel !== chatChannelRef.current) {
          chatChannelRef.current = data.channel;
          chatCursor.current = 0;
          setChat([]);
          setChatChannel(data.channel);
        }

        setChatConnected(data.connected);
        setChatProblem(data.error ?? '');
        if (data.messages.length > 0) {
          chatCursor.current = Math.max(
            chatCursor.current,
            ...data.messages.map((message) => message.seq),
          );
          setChat((current) => [...current, ...data.messages].slice(-MAX_CHAT));
        }
      } catch {
        // Keep the last messages; the next poll tries again.
      }
    };

    void load();
    const timer = window.setInterval(load, CHAT_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [role]);

  useEffect(() => {
    const element = previewRef.current;
    if (!element) return;
    element.srcObject = media;
    return () => {
      element.srcObject = null;
    };
  }, [media]);

  // Follow new chat lines only when the reader is already at the bottom.
  useEffect(() => {
    const element = chatListRef.current;
    if (!element || !atBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [chat]);

  const copy = async (text: string, key: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(
        () => setCopied((current) => (current === key ? null : current)),
        1_600,
      );
    } catch {
      setError('The browser did not allow the copy. Select the link by hand.');
    }
  };

  const stopStream = useCallback(async (): Promise<void> => {
    const pc = pcRef.current;
    pcRef.current = null;
    videoSenderRef.current = null;
    if (pc) pc.close();
    setAttached(false);

    videoTrackRef.current = null;
    audioTrackRef.current = null;
    mediaRef.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    mediaRef.current = null;
    setMedia(null);
    setCapturedSource(null);
    setCameraOn(false);
    setMicOn(true);

    try {
      const next = await request<BroadcastInfo>('/api/stream/broadcast', {
        method: 'POST',
        body: JSON.stringify({ action: 'stop' }),
      });
      setBroadcast(next);
    } catch {
      // The next status poll shows the server's view either way.
    }
    try {
      const next = await request<StreamState>('/api/stream/state');
      setState(next);
      setNotice('Stream stopped.');
    } catch {
      // The next poll shows the server's view either way.
    }
  }, []);

  // Reloading or closing this page drops the tab's capture, but the broadcast
  // runs on the server and keeps going: the covers and overlays stay on Twitch
  // until a studio links a capture again. Only the local capture is released.
  useEffect(() => {
    stopRef.current = stopStream;

    const onHide = (): void => {
      leavingRef.current = true;
      const pc = pcRef.current;
      pcRef.current = null;
      videoSenderRef.current = null;
      if (pc) pc.close();
      mediaRef.current?.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
    };
    const onShow = (): void => {
      leavingRef.current = false;
    };

    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
    };
  }, [stopStream]);

  /**
   * Hand this tab's capture to the server-side broadcast over WebRTC. The
   * headless page on the VM draws it with the overlays and publishes it; this
   * tab only sends the screen or camera.
   */
  const attach = useCallback(async (stream: MediaStream): Promise<void> => {
    const picture = stream.getVideoTracks()[0];
    if (!picture) throw new Error('The capture has no video');
    const previous = pcRef.current;
    pcRef.current = null;
    videoSenderRef.current = null;
    if (previous) previous.close();

    // The cursor skips answers meant for an earlier link.
    const baseline = await request<{ seq: number }>(
      '/api/stream/broadcast/signal?after=0',
    );
    let cursor = baseline.seq;

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pcRef.current = pc;
    videoSenderRef.current = pc.addTrack(picture, stream);
    const audio = stream.getAudioTracks()[0];
    if (audio) pc.addTrack(audio, stream);

    const detach = (): void => {
      if (pcRef.current !== pc) return;
      pcRef.current = null;
      videoSenderRef.current = null;
      setAttached(false);
      try {
        pc.close();
      } catch {
        // The connection is already closed.
      }
    };
    pc.addEventListener('connectionstatechange', () => {
      if (pcRef.current !== pc) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        detach();
        if (!leavingRef.current) {
          setNotice(
            'The capture left the stream. The stream is still live on the server; choose a source to put it back.',
          );
        }
      }
    });

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIce(pc, 3_000);
      const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
      await request('/api/stream/broadcast/signal', {
        method: 'POST',
        body: JSON.stringify({ data: { offer: sdp } }),
      });

      const deadline = Date.now() + 25_000;
      let answer = '';
      while (Date.now() < deadline && pcRef.current === pc) {
        const next = await request<{
          seq: number;
          messages: Array<{ seq: number; data?: { answer?: string } }>;
        }>(`/api/stream/broadcast/signal?after=${cursor}`);
        cursor = Math.max(cursor, next.seq);
        for (const message of next.messages) {
          if (typeof message.data?.answer === 'string') {
            answer = message.data.answer;
          }
        }
        if (answer) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (pcRef.current !== pc) return;
      if (!answer) {
        throw new Error('The stream page did not answer. Try Go live again.');
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      await waitForConnection(
        pc,
        15_000,
        'The stream page could not take the capture.',
        'The capture did not reach the stream in time.',
      );
      if (pcRef.current !== pc) return;
      setAttached(true);
    } catch (err) {
      detach();
      throw err;
    }
  }, []);

  /** Turn one overlay on or off; the OBS source follows on its next poll. */
  const toggleOverlay = async (
    id: ToggleOverlayId,
    enabled: boolean,
  ): Promise<void> => {
    setBusy(`overlay:${id}`);
    setError(null);
    try {
      const next = await request<StreamState>('/api/stream/overlays', {
        method: 'POST',
        body: JSON.stringify({ id, enabled }),
      });
      setState(next);
      setNotice(`${enabled ? 'Turned on' : 'Turned off'} the ${id} overlay.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const chooseScene = async (scene: Scene): Promise<void> => {
    setBusy(`scene:${scene}`);
    setError(null);
    try {
      const next = await request<StreamState>('/api/stream/scene', {
        method: 'POST',
        body: JSON.stringify({ scene }),
      });
      setState(next);
      setNotice(`Scene set to ${scene}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const saveKey = async (): Promise<void> => {
    if (!keyDraft.trim()) return;
    setBusy('key');
    setError(null);
    try {
      const next = await request<KeyInfo>('/api/stream/key', {
        method: 'PUT',
        body: JSON.stringify({ key: keyDraft.trim() }),
      });
      setKeyInfo(next);
      setKeyDraft('');
      setNotice('Stream key saved.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const removeKey = async (): Promise<void> => {
    if (!window.confirm('Remove the saved stream key?')) return;
    setBusy('key');
    setError(null);
    try {
      const next = await request<KeyInfo>('/api/stream/key', {
        method: 'DELETE',
      });
      setKeyInfo(next);
      setNotice('Stream key removed.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const capture = async (): Promise<void> => {
    setBusy('capture');
    setError(null);
    try {
      if (!devices) {
        setError(
          'This page cannot open a screen or camera. Open the studio over HTTPS in Chrome, Edge or Firefox.',
        );
        return;
      }
      if (source === 'screen' && !canShareScreen) {
        setError(
          embedded
            ? 'Screen capture is blocked inside an embedded preview. Open the studio in its own browser tab.'
            : 'This browser does not offer screen sharing. Choose the camera, or use Chrome, Edge or Firefox.',
        );
        return;
      }
      if (source === 'camera' && !canUseCamera) {
        setError(
          embedded
            ? 'Camera access is blocked inside an embedded preview. Open the studio in its own browser tab.'
            : 'This browser does not offer camera access here. Open the studio over HTTPS in Chrome, Edge or Firefox.',
        );
        return;
      }

      const next =
        source === 'screen' && devices.getDisplayMedia
          ? await devices.getDisplayMedia({
              video: { frameRate: 30 },
              audio: true,
            })
          : await devices.getUserMedia({
              video: { width: 1280, height: 720 },
              audio: true,
            });

      mediaRef.current?.getTracks().forEach((track) => track.stop());
      mediaRef.current = next;
      videoTrackRef.current = next.getVideoTracks()[0] ?? null;
      audioTrackRef.current = next.getAudioTracks()[0] ?? null;
      setMedia(next);
      setCapturedSource(source);
      if (micLocked && audioTrackRef.current) {
        audioTrackRef.current.enabled = false;
      }
      setMicOn(Boolean(audioTrackRef.current?.enabled ?? true));
      setCameraOn(source === 'camera');

      const [video] = next.getVideoTracks();
      // A screen share ends from the browser's own bar; the camera does not.
      // Unloading the page stops tracks too, and must not stop the broadcast.
      if (video && source === 'screen') {
        video.onended = () => {
          if (!leavingRef.current) void stopRef.current();
        };
      }

      // While a broadcast is running, a new capture goes straight onto it.
      const info = await request<BroadcastInfo>('/api/stream/broadcast').catch(
        () => null,
      );
      if (info?.active) {
        try {
          await attach(next);
          setNotice('The capture is on the stream.');
        } catch (err) {
          setError(errorText(err));
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setError('Screen or camera access was cancelled.');
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(null);
    }
  };

  /**
   * The starting soon and break screens carry no live audio, so the mic stays
   * muted while either one is on screen. A new capture is muted the same way.
   */
  const micLocked = state?.scene === 'starting' || state?.scene === 'brb';

  useEffect(() => {
    if (!micLocked) return;
    const track = audioTrackRef.current;
    if (track) track.enabled = false;
    setMicOn(false);
  }, [micLocked]);

  const toggleMic = (): void => {
    if (micLocked) {
      setError(
        'The microphone stays muted on the starting soon and break screens.',
      );
      return;
    }
    const track = audioTrackRef.current;
    if (!track) {
      setError('This capture has no microphone to mute.');
      return;
    }
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
    setNotice(track.enabled ? 'Microphone on.' : 'Microphone muted.');
  };

  /**
   * Turn the camera off without ending the broadcast: stop the hardware track,
   * so the stage draws black in its place. Turning it back on acquires a new
   * track and hands it to the preview, which the stage reads from.
   */
  const toggleCamera = async (): Promise<void> => {
    if (!cameraInStream) {
      setError('The screen capture has no camera. Choose the camera source.');
      return;
    }

    if (cameraOn) {
      const track = videoTrackRef.current;
      videoTrackRef.current = null;
      if (track) {
        track.onended = null;
        track.stop();
      }
      try {
        await videoSenderRef.current?.replaceTrack(null);
      } catch {
        // A stopped track tells the stream the same thing.
      }
      setCameraOn(false);
      setNotice('Camera off. The stream keeps running.');
      return;
    }

    if (!devices?.getUserMedia) {
      setError(
        embedded
          ? 'Camera access is blocked inside an embedded preview. Open the studio in its own browser tab.'
          : 'This browser does not offer camera access here.',
      );
      return;
    }

    setBusy('camera');
    setError(null);
    try {
      const stream = await devices.getUserMedia({
        video: { width: 1280, height: 720 },
      });
      const [track] = stream.getVideoTracks();
      if (!track) throw new Error('The camera returned no video');

      videoTrackRef.current = track;
      const audio = mediaRef.current?.getAudioTracks() ?? [];
      const next = new MediaStream([track, ...audio]);
      mediaRef.current = next;
      setMedia(next);
      if (pcRef.current && videoSenderRef.current) {
        try {
          await videoSenderRef.current.replaceTrack(track);
        } catch {
          // The next Go live sends the new camera track.
        }
      }
      setCameraOn(true);
      setNotice('Camera on.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Go live: the server starts the broadcast browser if it is not already on,
   * then this tab links its capture to that page. After that the stream lives
   * on the server: reloading or closing this page only drops the capture.
   */
  const goLive = async (): Promise<void> => {
    const stream = mediaRef.current;
    if (!stream) {
      setError('Choose a screen or camera first.');
      return;
    }
    const video = videoTrackRef.current;
    if (!video || video.readyState !== 'live') {
      setError(
        'No video is going out. Turn the camera on, or choose a screen, then press Go live.',
      );
      return;
    }

    setBusy('live');
    setError(null);
    let startedHere = false;
    try {
      let info = await request<BroadcastInfo>('/api/stream/broadcast').catch(
        () => null,
      );
      if (!info?.active) {
        info = await request<BroadcastInfo>('/api/stream/broadcast', {
          method: 'POST',
          body: JSON.stringify({ action: 'start' }),
        });
        startedHere = true;
        setBroadcast(info);
        if (info.error) throw new Error(info.error);
      }
      await attach(stream);
      setNotice(
        startedHere
          ? 'You are live. The stream runs on the server, so reloading or closing this page does not end it.'
          : 'The capture is on the stream.',
      );
      const shared = await request<StreamState>('/api/stream/state').catch(
        () => null,
      );
      if (shared) setState(shared);
    } catch (err) {
      if (startedHere) {
        try {
          const next = await request<BroadcastInfo>('/api/stream/broadcast', {
            method: 'POST',
            body: JSON.stringify({ action: 'stop' }),
          });
          setBroadcast(next);
        } catch {
          // The status poll shows the server's view either way.
        }
      }
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const sendChat = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const text = chatDraft.trim();
    if (!text) return;
    setBusy('chat');
    try {
      await request('/api/stream/chat', {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      setChatDraft('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  /** One moderation call; a clip answers with the URL to show. */
  const moderate = async (
    payload: Record<string, unknown>,
    success: string,
  ): Promise<void> => {
    const action = String(payload.action ?? 'action');
    setBusy(`mod:${action}`);
    setError(null);
    try {
      const result = await request<{ ok: boolean; url?: string }>(
        '/api/stream/moderation',
        { method: 'POST', body: JSON.stringify(payload) },
      );
      setNotice(result.url ? `${success} ${result.url}` : success);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const deleteMessage = async (message: ChatMessage): Promise<void> => {
    setChat((current) => current.filter((entry) => entry.id !== message.id));
    await moderate(
      { action: 'delete', messageId: message.id },
      'Message deleted.',
    );
  };

  const timeoutUser = async (message: ChatMessage): Promise<void> => {
    await moderate(
      { action: 'timeout', user: message.user, seconds: 600 },
      `${message.name} timed out for 10 minutes.`,
    );
  };

  const banUser = async (message: ChatMessage): Promise<void> => {
    if (!window.confirm(`Ban ${message.name} from the chat?`)) return;
    await moderate(
      { action: 'ban', user: message.user },
      `${message.name} banned.`,
    );
  };

  const runComposer = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const text = composerText.trim();
    if (!text) return;
    if (composer === 'title') {
      await moderate({ action: 'title', title: text }, 'Stream title updated.');
      setLiveInfo((current) =>
        current ? { ...current, title: text } : current,
      );
    } else if (composer === 'announce') {
      await moderate(
        { action: 'announce', message: text },
        'Announcement sent.',
      );
    }
    setComposer(null);
    setComposerText('');
  };

  const sendTest = async (): Promise<void> => {
    setBusy('alert');
    setError(null);
    try {
      await request('/api/stream/alert', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'test',
          name: 'Test alert',
          message: 'This is a test alert',
        }),
      });
      setNotice('Test alert sent.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const createInvite = async (): Promise<void> => {
    setBusy('invite');
    setError(null);
    try {
      const next = await request<{ invite: Invite; url: string }>(
        '/api/stream/invites',
        {
          method: 'POST',
          body: JSON.stringify({
            role: inviteRole,
            label: inviteLabel.trim(),
            hours: Number(inviteHours) || 24,
          }),
        },
      );
      setInviteUrl(next.url);
      setInvites((current) => [next.invite, ...current]);
      setInviteLabel('');
      setNotice('Invite created. It works once.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const revokeInvite = async (id: string): Promise<void> => {
    if (!window.confirm('Revoke this invite? The link stops working now.')) {
      return;
    }
    setBusy(`revoke:${id}`);
    setError(null);
    try {
      await request(`/api/stream/invites/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setInvites((current) => current.filter((invite) => invite.id !== id));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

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

  const startedAt = state?.startedAt ?? liveInfo?.startedAt ?? null;
  const elapsedMs = startedAt
    ? Math.max(0, now - new Date(startedAt).getTime())
    : 0;
  const viewers = liveInfo?.viewers ?? 0;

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
            <FaBroadcastTower className="h-5 w-5" />
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-base-content">
            Stream studio
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-base-content/60">
            Go live from this browser, run the overlays, and keep the chat and
            the stream controls in one place.
          </p>

          <a
            href="/api/stream/login"
            data-discord-login="/api/stream/login"
            className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-content"
          >
            Sign in with Discord
          </a>
          <p className="mt-4 text-[11px] leading-relaxed text-base-content/40">
            An invite link opens this page and signs you in automatically. Only
            the site owner can create invites.
          </p>
        </section>

        <Toasts items={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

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
              <FaBroadcastTower className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-base-content sm:text-2xl">
                Stream studio
              </h1>
              <p className="mt-0.5 truncate text-xs text-base-content/50">
                {session.name || 'Signed in'} · {ROLE_LABELS[session.role]}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex h-9 items-center gap-2 rounded-full px-3 text-xs font-semibold ${
                live
                  ? 'bg-error-soft text-error'
                  : 'bg-field text-base-content/55'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  live ? 'bg-error' : 'bg-base-content/30'
                }`}
              />
              {live
                ? broadcast?.publishing
                  ? 'Live'
                  : 'Starting…'
                : 'Offline'}
            </span>
            <span className="inline-flex h-9 items-center rounded-full bg-field px-3 text-xs tabular-nums text-base-content/60">
              {clock(elapsedMs)}
            </span>
            <span className="inline-flex h-9 items-center rounded-full bg-field px-3 text-xs tabular-nums text-base-content/60">
              {viewers.toLocaleString('en-US')} watching
            </span>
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

      {/* Preview and the controls used most during a show. */}
      <section className="overflow-hidden rounded-[var(--radius-box)] bg-panel">
        <div
          ref={stageRef}
          className="relative aspect-video w-full overflow-hidden bg-black"
        >
          {/* A fixed 1920 x 1080 canvas, scaled down to the preview box, so
              the overlays keep the size and place the viewers see. */}
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{
              width: 1920,
              height: 1080,
              transform: `scale(${stageWidth > 0 ? stageWidth / 1920 : 0})`,
            }}
          >
            <video
              ref={previewRef}
              muted
              autoPlay
              playsInline
              className="absolute inset-0 h-full w-full object-contain"
            />

            {/* What viewers see: the scene screen, or the live overlays. */}
            {/* The covers animate in and out the same way the OBS source does. */}
            <AnimatePresence>
              {state?.scene === 'starting' ? (
                <motion.div
                  key="starting"
                  className="absolute inset-0"
                  initial={reduce ? false : { opacity: 0, scale: 1.04 }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    transition: {
                      duration: reduce ? 0 : 0.65,
                      ease: sceneEase,
                    },
                  }}
                  exit={{
                    opacity: 0,
                    scale: 1.02,
                    transition: {
                      duration: reduce ? 0 : 0.45,
                      ease: sceneEase,
                    },
                  }}
                >
                  <StartingScreen state={overlayState} />
                </motion.div>
              ) : state?.scene === 'brb' ? (
                <motion.div
                  key="brb"
                  className="absolute inset-0"
                  initial={reduce ? false : { opacity: 0, scale: 1.04 }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    transition: {
                      duration: reduce ? 0 : 0.65,
                      ease: sceneEase,
                    },
                  }}
                  exit={{
                    opacity: 0,
                    scale: 1.02,
                    transition: {
                      duration: reduce ? 0 : 0.45,
                      ease: sceneEase,
                    },
                  }}
                >
                  <BrbScreen state={overlayState} />
                </motion.div>
              ) : null}
            </AnimatePresence>
            {state?.scene === 'live' ? (
              <>
                <OverlayMount
                  show={
                    state?.overlays?.goal !== false &&
                    overlayState?.goal?.enabled === true &&
                    overlayState.goal.target > 0
                  }
                  className="absolute inset-x-0 bottom-10"
                >
                  <GoalBar state={overlayState} />
                </OverlayMount>
                <OverlayMount
                  show={
                    state?.overlays?.subathon !== false &&
                    overlayState?.subathon?.enabled === true
                  }
                  className="absolute right-8 top-8 w-[520px] max-w-[90%]"
                >
                  <SubathonClock state={overlayState} />
                </OverlayMount>
                <OverlayMount
                  show={state?.overlays?.chat !== false}
                  className="absolute left-8 top-8 w-[420px] max-w-[90%]"
                >
                  <ChatOverlay
                    messages={chat}
                    channel={chatChannel}
                    connected={chatConnected}
                  />
                </OverlayMount>
                <OverlayMount
                  show={state?.overlays?.alerts !== false}
                  className="absolute inset-0"
                >
                  <AlertBox state={overlayState} />
                </OverlayMount>
              </>
            ) : null}
          </div>
        </div>

        <div className="grid gap-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 rounded-full bg-field p-1">
              {SCENE_OPTIONS.map((option) => {
                const active = state?.scene === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    disabled={busy !== null}
                    onClick={() => void chooseScene(option.id)}
                    className={`h-8 rounded-full px-3 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                      active
                        ? 'bg-primary text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              {micOn && !micLocked ? 'Mic on' : 'Muted'} ·{' '}
              {cameraInStream
                ? cameraOn
                  ? 'Camera on'
                  : 'Camera off'
                : capturedSource === 'screen'
                  ? 'Screen'
                  : 'No source'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Control
              label={micOn && !micLocked ? 'Mic on' : 'Muted'}
              icon={
                micOn && !micLocked ? (
                  <FaMicrophone className="h-3.5 w-3.5" />
                ) : (
                  <FaMicrophoneSlash className="h-3.5 w-3.5" />
                )
              }
              active={micOn && !micLocked}
              disabled={!hasMicrophone || micLocked}
              onClick={toggleMic}
              title={
                micLocked
                  ? 'The microphone stays muted on the starting soon and break screens'
                  : hasMicrophone
                    ? 'Mute or unmute the microphone without stopping the stream'
                    : 'This capture has no microphone'
              }
            />
            <Control
              label={
                cameraInStream
                  ? cameraOn
                    ? 'Camera on'
                    : 'Camera off'
                  : 'Camera'
              }
              icon={
                cameraOn ? (
                  <FaVideo className="h-3.5 w-3.5" />
                ) : (
                  <FaVideoSlash className="h-3.5 w-3.5" />
                )
              }
              active={cameraOn}
              disabled={busy !== null || !canUseCamera || !cameraInStream}
              onClick={() => void toggleCamera()}
              title={
                cameraInStream
                  ? 'Turn the camera off without stopping the stream'
                  : 'The screen capture has no camera'
              }
            />

            {live ? (
              <>
                {!attached ? (
                  <Control
                    label={
                      busy === 'live' ? 'Connecting…' : 'Put capture on stream'
                    }
                    icon={<FaPlay className="h-3 w-3" />}
                    onClick={() => void goLive()}
                    disabled={!media || busy !== null}
                    title="Send this tab's capture to the running stream"
                  />
                ) : null}
                <Control
                  label="Stop"
                  icon={<FaStop className="h-3 w-3" />}
                  tone="danger"
                  onClick={() => void stopStream()}
                  title="Stop the broadcast"
                />
              </>
            ) : (
              <Control
                label={busy === 'live' ? 'Going live…' : 'Go live'}
                icon={<FaPlay className="h-3 w-3" />}
                onClick={() => void goLive()}
                disabled={
                  !media ||
                  busy !== null ||
                  (role === 'owner' && !keyInfo.configured)
                }
              />
            )}

            <div className="flex rounded-full bg-field p-1">
              {(
                [
                  { id: 'screen', label: 'Screen', icon: FaDesktop },
                  { id: 'camera', label: 'Camera', icon: FaVideo },
                ] as const
              ).map((option) => {
                const Icon = option.icon;
                const active = source === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    disabled={
                      busy !== null ||
                      (option.id === 'screen' ? !canShareScreen : !canUseCamera)
                    }
                    onClick={() => setSource(option.id)}
                    className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                      active
                        ? 'bg-primary text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    {option.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void capture()}
              disabled={busy !== null}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-field px-4 text-xs font-semibold text-base-content/70 transition-colors hover:text-base-content disabled:opacity-40"
            >
              <FaDesktop className="h-3 w-3" />
              {busy === 'capture'
                ? 'Opening…'
                : media
                  ? 'Change source'
                  : 'Choose a source'}
            </button>
          </div>

          {!media ? (
            <p className="text-[11px] leading-relaxed text-base-content/40">
              No source yet. Choose a screen or camera, then press Go live.
            </p>
          ) : null}
          {live && !attached ? (
            <p className="text-[11px] leading-relaxed text-base-content/40">
              The stream is still live on the server. Choose a source to put
              your screen or camera back on it; until then viewers see the
              covers and overlays on a dark frame.
            </p>
          ) : null}
          {source === 'screen' && !canShareScreen ? (
            <p className="text-[11px] leading-relaxed text-base-content/40">
              {embedded
                ? 'Screen capture is blocked inside an embedded preview. Open the studio in its own browser tab, or use the camera.'
                : 'This browser does not offer screen sharing. Use the camera, or open the studio in Chrome, Edge or Firefox.'}
            </p>
          ) : null}
          {source === 'camera' && !canUseCamera ? (
            <p className="text-[11px] leading-relaxed text-base-content/40">
              This browser does not offer a camera here. Open the studio in its
              own browser tab over HTTPS.
            </p>
          ) : null}
          {role === 'owner' && !keyInfo.configured ? (
            <p className="text-[11px] leading-relaxed text-base-content/40">
              Save your Twitch stream key below to turn on the Go live button.
            </p>
          ) : null}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Chat and moderation, the busiest part of a live show. */}
        <section className="rounded-[var(--radius-box)] bg-panel p-4 sm:p-5 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FaComment className="h-3.5 w-3.5 text-primary" />
              <h2 className="text-sm font-semibold text-base-content">Chat</h2>
              {chatChannel ? (
                <span className="text-[11px] text-base-content/40">
                  #{chatChannel}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-[10px] font-semibold uppercase tracking-[0.1em] ${
                  chatConnected
                    ? 'bg-success-soft text-success'
                    : 'bg-field text-base-content/45'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    chatConnected ? 'bg-success' : 'bg-base-content/30'
                  }`}
                />
                {chatConnected ? 'Connected' : 'Offline'}
              </span>
              <button
                type="button"
                onClick={() => setChatOpen((current) => !current)}
                aria-expanded={chatOpen}
                className="inline-flex h-7 items-center rounded-full bg-field px-2.5 text-[11px] font-medium text-base-content/55 transition-colors hover:text-base-content"
              >
                {chatOpen ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {canModerate ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm('Clear the chat for everyone?')) return;
                  void moderate({ action: 'clear' }, 'Chat cleared.');
                }}
                disabled={busy !== null}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/60 transition-colors hover:text-base-content disabled:opacity-40"
              >
                <FaTrash className="h-2.5 w-2.5" />
                Clear chat
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposer('announce');
                  setComposerText('');
                }}
                disabled={busy !== null}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/60 transition-colors hover:text-base-content disabled:opacity-40"
              >
                <FaBell className="h-2.5 w-2.5" />
                Announce
              </button>
              <button
                type="button"
                onClick={() =>
                  void moderate({ action: 'clip' }, 'Clip created:')
                }
                disabled={busy !== null || !live}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/60 transition-colors hover:text-base-content disabled:opacity-40"
              >
                <FaVideo className="h-2.5 w-2.5" />
                Clip
              </button>
              <button
                type="button"
                onClick={() =>
                  void moderate(
                    { action: 'marker', description: 'Highlight' },
                    'Stream marker added.',
                  )
                }
                disabled={busy !== null || !live}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/60 transition-colors hover:text-base-content disabled:opacity-40"
              >
                <FaTag className="h-2.5 w-2.5" />
                Marker
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposer('title');
                  setComposerText(liveInfo?.title ?? '');
                }}
                disabled={busy !== null}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/60 transition-colors hover:text-base-content disabled:opacity-40"
              >
                <FaTag className="h-2.5 w-2.5" />
                Set title
              </button>
            </div>
          ) : null}

          {composer ? (
            <form
              onSubmit={(event) => void runComposer(event)}
              className="mt-3 flex flex-wrap items-center gap-2 rounded-[16px] bg-field p-2"
            >
              <input
                value={composerText}
                onChange={(event) => setComposerText(event.target.value)}
                maxLength={composer === 'title' ? 140 : 500}
                placeholder={
                  composer === 'title'
                    ? 'New stream title'
                    : 'Announcement to highlight in chat'
                }
                className="h-9 min-w-0 flex-1 rounded-full bg-panel px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              />
              <button
                type="submit"
                disabled={!composerText.trim() || busy !== null}
                className="h-9 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content disabled:opacity-50"
              >
                {composer === 'title' ? 'Save title' : 'Send'}
              </button>
              <button
                type="button"
                onClick={() => setComposer(null)}
                className="h-9 rounded-full px-3 text-xs font-medium text-base-content/50 hover:text-base-content"
              >
                Cancel
              </button>
            </form>
          ) : null}

          {chatOpen ? (
            <>
              <div
                ref={chatListRef}
                onScroll={(event) => {
                  const box = event.currentTarget;
                  atBottomRef.current =
                    box.scrollHeight - box.scrollTop - box.clientHeight < 60;
                }}
                className="mt-3 h-[min(52vh,460px)] overflow-y-auto overscroll-contain rounded-[16px] bg-field p-3"
              >
                {!chatConnected ? (
                  <p className="rounded-[12px] bg-panel px-3 py-2 text-[11px] leading-relaxed text-base-content/50">
                    {chatProblem ||
                      'Chat connects through Twitch. Reconnect Twitch in the admin console so the site is granted chat and moderation permissions.'}
                  </p>
                ) : null}

                {chat.length === 0 ? (
                  <p className="px-1 py-6 text-center text-xs text-base-content/40">
                    {chatConnected
                      ? 'No messages yet. Say hello below.'
                      : 'Messages appear here once chat connects.'}
                  </p>
                ) : (
                  <ul className="grid gap-1.5">
                    {chat.map((message) => (
                      <li
                        key={`${message.id}-${message.seq}`}
                        className="group flex items-start gap-2 rounded-[10px] px-1.5 py-1 hover:bg-row"
                      >
                        <div className="min-w-0 flex-1 text-[13px] leading-snug">
                          <span className="mr-1.5 inline-flex translate-y-[1px] items-center gap-1">
                            {message.broadcaster ? (
                              <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-primary">
                                Host
                              </span>
                            ) : message.mod ? (
                              <span className="rounded-full bg-success-soft px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-success">
                                Mod
                              </span>
                            ) : message.sub ? (
                              <span className="rounded-full bg-field px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-base-content/45">
                                Sub
                              </span>
                            ) : null}
                          </span>
                          <span
                            className="font-semibold"
                            style={
                              message.color
                                ? { color: message.color }
                                : undefined
                            }
                          >
                            {message.name || message.user}
                          </span>
                          <span className="text-base-content/40">: </span>
                          <span className="break-words text-base-content/80">
                            {message.text}
                          </span>
                        </div>

                        {canModerate ? (
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              title={`Delete the message from ${message.name}`}
                              aria-label={`Delete the message from ${message.name}`}
                              disabled={busy !== null}
                              onClick={() => void deleteMessage(message)}
                              className="grid h-6 w-6 place-items-center rounded-full text-base-content/40 hover:bg-tint hover:text-error disabled:opacity-40"
                            >
                              <FaTrash className="h-2.5 w-2.5" />
                            </button>
                            <button
                              type="button"
                              title={`Time out ${message.name} for 10 minutes`}
                              aria-label={`Time out ${message.name} for 10 minutes`}
                              disabled={busy !== null}
                              onClick={() => void timeoutUser(message)}
                              className="grid h-6 w-6 place-items-center rounded-full text-base-content/40 hover:bg-tint hover:text-base-content disabled:opacity-40"
                            >
                              <FaClock className="h-2.5 w-2.5" />
                            </button>
                            <button
                              type="button"
                              title={`Ban ${message.name}`}
                              aria-label={`Ban ${message.name}`}
                              disabled={busy !== null}
                              onClick={() => void banUser(message)}
                              className="grid h-6 w-6 place-items-center rounded-full text-base-content/40 hover:bg-tint hover:text-error disabled:opacity-40"
                            >
                              <FaBan className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <form
                onSubmit={(event) => void sendChat(event)}
                className="mt-2 flex items-end gap-2"
              >
                <label className="min-w-0 flex-1">
                  <span className="sr-only">Chat message</span>
                  <input
                    value={chatDraft}
                    onChange={(event) => setChatDraft(event.target.value)}
                    maxLength={CHAT_LIMIT}
                    placeholder={
                      chatConnected ? 'Send a message' : 'Chat is not connected'
                    }
                    disabled={!chatConnected}
                    className="w-full rounded-[14px] border-0 bg-field px-3.5 py-2.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary disabled:opacity-50"
                  />
                </label>
                <button
                  type="submit"
                  disabled={
                    !chatConnected || !chatDraft.trim() || busy === 'chat'
                  }
                  className="h-10 shrink-0 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content disabled:opacity-40"
                >
                  Send
                </button>
                <span className="hidden shrink-0 pb-3 text-[10px] tabular-nums text-base-content/30 sm:inline">
                  {chatDraft.length}/{CHAT_LIMIT}
                </span>
              </form>
            </>
          ) : null}
        </section>

        {/* Quick actions and the stream key. */}
        <div className="grid content-start gap-6">
          <section className="min-w-0 rounded-[var(--radius-box)] bg-panel p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-base-content">Stream</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-base-content/45">
              {liveInfo?.connected
                ? liveInfo.live
                  ? `${liveInfo.title || 'Untitled stream'}${
                      liveInfo.game ? ` · ${liveInfo.game}` : ''
                    }`
                  : live
                    ? 'Connected. Twitch does not show the channel as live yet.'
                    : 'Twitch says the channel is offline.'
                : 'Connect Twitch in the admin console to read the channel.'}
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-[14px] bg-field px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Viewers
                </p>
                <p className="text-lg font-semibold tabular-nums text-base-content">
                  {viewers.toLocaleString('en-US')}
                </p>
              </div>
              <div className="rounded-[14px] bg-field px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Uptime
                </p>
                <p className="text-lg font-semibold tabular-nums text-base-content">
                  {clock(elapsedMs)}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void sendTest()}
                disabled={busy !== null}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/65 transition-colors hover:text-base-content disabled:opacity-40"
              >
                <FaBell className="h-2.5 w-2.5" />
                Test alert
              </button>
              <button
                type="button"
                onClick={() =>
                  void copy(
                    `${window.location.origin}/overlay/alerts`,
                    'overlay',
                  )
                }
                disabled={busy !== null}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/65 transition-colors hover:text-base-content disabled:opacity-40"
              >
                {copied === 'overlay' ? (
                  <FaCheck className="h-2.5 w-2.5 text-success" />
                ) : (
                  <FaClipboard className="h-2.5 w-2.5" />
                )}
                Copy overlay link
              </button>
            </div>
          </section>

          <section className="min-w-0 rounded-[var(--radius-box)] bg-panel p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <FaBell className="h-3.5 w-3.5 text-primary" />
              <h2 className="text-sm font-semibold text-base-content">
                Overlays
              </h2>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-base-content/45">
              Switch one off and its OBS source draws nothing. The cover screens
              follow the scene. The gear opens its settings.
            </p>
            <ul className="mt-3 grid gap-1.5">
              {OVERLAY_ITEMS.map((item) => {
                const enabled = state?.overlays?.[item.id] !== false;
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-1 rounded-[16px] bg-field pl-3 pr-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      {item.toggleable ? (
                        <Toggle
                          label={item.label}
                          checked={enabled}
                          onChange={(value) =>
                            void toggleOverlay(
                              item.id as ToggleOverlayId,
                              value,
                            )
                          }
                        />
                      ) : (
                        <p className="py-2 text-[15px] font-medium text-base-content">
                          {item.label}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`${item.label} settings`}
                      title={`${item.label} settings`}
                      onClick={() => setSettingsFor(item.id)}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-base-content/45 transition-colors hover:bg-tint hover:text-base-content"
                    >
                      <FaCog className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {role === 'owner' ? (
            <section className="min-w-0 rounded-[var(--radius-box)] bg-panel p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <FaKey className="h-3.5 w-3.5 text-primary" />
                <h2 className="text-sm font-semibold text-base-content">
                  Stream key
                </h2>
              </div>
              <div className="mt-3 grid gap-2">
                <input
                  type="password"
                  value={keyDraft}
                  onChange={(event) => setKeyDraft(event.target.value)}
                  placeholder={
                    keyInfo.configured
                      ? `Saved: ${keyInfo.hint}`
                      : 'Paste the stream key from Twitch'
                  }
                  autoComplete="off"
                  className="w-full rounded-[14px] border-0 bg-field px-3.5 py-2.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void saveKey()}
                    disabled={!keyDraft.trim() || busy !== null}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-content disabled:opacity-50"
                  >
                    <FaKey className="h-2.5 w-2.5" />
                    {busy === 'key' ? 'Saving…' : 'Save key'}
                  </button>
                  {keyInfo.configured ? (
                    <button
                      type="button"
                      onClick={() => void removeKey()}
                      disabled={busy !== null}
                      className="inline-flex h-9 items-center rounded-full bg-field px-3.5 text-xs font-medium text-base-content/60 transition-colors hover:text-base-content disabled:opacity-50"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <p className="text-[11px] leading-relaxed text-base-content/40">
                  Twitch dashboard, Settings → Stream. It stays on the server
                  and never reaches this page.
                </p>
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6">
        {role === 'owner' ? (
          <section className="min-w-0 rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-[var(--radius-field)] bg-primary-soft text-primary">
                <FaUserFriends className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-lg font-semibold text-base-content">
                  Collaborators
                </h2>
                <p className="text-xs text-base-content/50">
                  Invite links let someone help without an account.
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5">
                <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/40">
                  Role
                </span>
                <select
                  value={inviteRole}
                  onChange={(event) =>
                    setInviteRole(event.target.value as InviteRole)
                  }
                  className="h-11 rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                >
                  <option value="producer">
                    Producer: start and stop, switch scenes
                  </option>
                  <option value="overlay">
                    Overlay crew: switch scenes and send alerts
                  </option>
                </select>
              </label>

              <label className="grid gap-1.5">
                <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/40">
                  Name (optional)
                </span>
                <input
                  value={inviteLabel}
                  onChange={(event) => setInviteLabel(event.target.value)}
                  placeholder="Who is this for?"
                  maxLength={40}
                  className="h-11 rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                />
              </label>

              <label className="grid gap-1.5">
                <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/40">
                  Expires in hours
                </span>
                <input
                  value={inviteHours}
                  onChange={(event) => setInviteHours(event.target.value)}
                  inputMode="numeric"
                  className="h-11 rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                />
              </label>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => void createInvite()}
                  disabled={busy !== null}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content disabled:opacity-50"
                >
                  <FaUserFriends className="h-3.5 w-3.5" />
                  {busy === 'invite' ? 'Creating…' : 'Create invite'}
                </button>
              </div>
            </div>

            {inviteUrl ? (
              <div className="mt-4 flex min-w-0 items-center gap-3 rounded-[18px] bg-field p-3">
                <p className="min-w-0 flex-1 truncate text-xs text-base-content/60">
                  {inviteUrl}
                </p>
                <button
                  type="button"
                  aria-label="Copy the invite link"
                  title="Copy the invite link"
                  onClick={() => void copy(inviteUrl, 'invite')}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-base-content/50 transition-colors hover:bg-tint hover:text-base-content"
                >
                  {copied === 'invite' ? (
                    <FaCheck className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <FaClipboard className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            ) : null}

            <p className="mt-3 text-[11px] leading-relaxed text-base-content/40">
              The link works once and expires on its own. Revoke it and it stops
              working at once.
              <br />
              An invite opens this studio only. It never grants the admin
              console or the stream key.
            </p>

            {invites.length > 0 ? (
              <ul className="mt-4 grid gap-2">
                {invites.map((invite) => (
                  <li
                    key={invite.id}
                    className="flex flex-wrap items-center gap-3 rounded-[18px] bg-field p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-base-content">
                        {invite.label || 'Unnamed'} · {ROLE_LABELS[invite.role]}
                      </p>
                      <p className="mt-0.5 text-[11px] text-base-content/45">
                        {inviteDetail(invite)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void revokeInvite(invite.id)}
                      disabled={busy !== null}
                      className="inline-flex h-8 items-center rounded-full bg-row px-3 text-xs font-medium text-base-content/60 transition-colors hover:text-base-content disabled:opacity-50"
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-base-content/45">
                No invites yet.
              </p>
            )}
          </section>
        ) : null}
      </div>

      {settingsFor ? (
        <OverlaySettingsSheet
          id={settingsFor}
          state={overlayState}
          copied={copied}
          busy={busy !== null}
          onCopy={(text, key) => void copy(text, key)}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => setOverlayState(next)}
          onTestAlert={() => void sendTest()}
        />
      ) : null}

      <Toasts items={toasts} onDismiss={dismissToast} />
    </motion.div>
  );
};

export default StudioPage;
