import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  FaBell,
  FaBroadcastTower,
  FaCheck,
  FaClipboard,
  FaDesktop,
  FaKey,
  FaLink,
  FaPlay,
  FaSignOutAlt,
  FaStop,
  FaUserFriends,
  FaVideo,
} from 'react-icons/fa';
import { fadeUp, press, spring } from '../../utils/motion';
import { Toasts, type ToastItem } from '../admin-page/ui';

type Role = 'owner' | 'producer' | 'overlay';
type Scene = 'starting' | 'live' | 'brb';
type InviteRole = 'producer' | 'overlay';

interface StreamSession {
  role: Role | null;
  name: string;
}

interface StreamState {
  live: boolean;
  scene: Scene;
  startedAt: string | null;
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

const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  producer: 'Producer',
  overlay: 'Overlay crew',
};

const SCENE_OPTIONS: Array<{ id: Scene; label: string; hint: string }> = [
  {
    id: 'starting',
    label: 'Starting soon',
    hint: 'The countdown before the stream starts.',
  },
  { id: 'live', label: 'Live', hint: 'The live scene, with no cover.' },
  { id: 'brb', label: 'Be right back', hint: 'The break screen.' },
];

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

/** Wait for a complete SDP, or send what we have after the timeout. */
const waitForIce = (pc: RTCPeerConnection, timeoutMs: number): Promise<void> =>
  new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const finish = (): void => {
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = (): void => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });

/** Twitch's WHIP ingest wants H.264 video; keep it first when offered. */
const preferH264 = (pc: RTCPeerConnection): void => {
  const reader = (
    RTCRtpSender as unknown as {
      getCapabilities?: (kind: string) => RTCRtpCapabilities | null;
    }
  ).getCapabilities;
  const capabilities = reader?.('video');
  if (!capabilities) return;
  const h264 = capabilities.codecs.filter((codec) =>
    /h264/i.test(codec.mimeType),
  );
  if (h264.length === 0) return;
  const rest = capabilities.codecs.filter(
    (codec) => !/h264/i.test(codec.mimeType),
  );
  for (const transceiver of pc.getTransceivers()) {
    try {
      transceiver.setCodecPreferences([...h264, ...rest]);
    } catch {
      // A browser that refuses the order still negotiates its own codecs.
    }
  }
};

/** One overlay link with its own copy button. */
const CopyLink = ({
  path,
  label,
  hint,
  copied,
  onCopy,
}: {
  path: string;
  label: string;
  hint: string;
  copied: string | null;
  onCopy: (text: string, key: string) => void;
}) => {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const url = `${origin}${path}`;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-[18px] bg-field p-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-base-content">{label}</p>
        <p className="mt-0.5 truncate text-xs text-base-content/45">{url}</p>
        <p className="mt-1 text-[11px] leading-relaxed text-base-content/40">
          {hint}
        </p>
      </div>
      <button
        type="button"
        aria-label={`Copy the ${label} link`}
        title={`Copy the ${label} link`}
        onClick={() => onCopy(url, path)}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-base-content/50 transition-colors hover:bg-tint hover:text-base-content"
      >
        {copied === path ? (
          <FaCheck className="h-3.5 w-3.5 text-success" />
        ) : (
          <FaClipboard className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  );
};

/**
 * The stream studio: one page to start the broadcast from the browser, switch
 * the scene overlay, invite people and hand out the overlay links.
 *
 * The browser sends media to Twitch over WHIP through `/api/stream/whip`, so
 * the stream key stays on the server. The scene is stored on the server too, so
 * the overlay follows a switch made on a phone or by a collaborator.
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

  const [invites, setInvites] = useState<Invite[]>([]);
  const [inviteRole, setInviteRole] = useState<InviteRole>('producer');
  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteHours, setInviteHours] = useState('24');
  const [inviteUrl, setInviteUrl] = useState('');

  const [now, setNow] = useState(() => Date.now());
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const mediaRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const stopRef = useRef<() => Promise<void>>(async () => undefined);

  const toastId = useRef(0);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const role = session?.role ?? null;
  const canBroadcast = role === 'owner' || role === 'producer';
  const live = Boolean(state?.live);

  const devices =
    typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  /** An iframe without screen or camera permission hides both methods. */
  const embedded = typeof window !== 'undefined' && window.self !== window.top;
  const canShareScreen = typeof devices?.getDisplayMedia === 'function';
  const canUseCamera = typeof devices?.getUserMedia === 'function';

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

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (role !== 'owner') return;
    void request<KeyInfo>('/api/stream/key')
      .then((next) => setKeyInfo(next))
      .catch(() => undefined);
    void request<{ invites: Invite[] }>('/api/stream/invites')
      .then((next) => setInvites(next.invites))
      .catch(() => undefined);
  }, [role]);

  useEffect(() => {
    const element = previewRef.current;
    if (!element) return;
    element.srcObject = media;
    return () => {
      element.srcObject = null;
    };
  }, [media]);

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
    if (pc) pc.close();

    mediaRef.current?.getTracks().forEach((track) => track.stop());
    mediaRef.current = null;
    setMedia(null);

    try {
      await fetch('/api/stream/whip', {
        method: 'DELETE',
        cache: 'no-store',
      });
    } catch {
      // The Twitch session ends by itself when the connection drops.
    }
    try {
      const next = await request<StreamState>('/api/stream/live', {
        method: 'POST',
        body: JSON.stringify({ live: false }),
      });
      setState(next);
    } catch {
      // The next poll shows the server's view either way.
    }
  }, []);

  // Closing or reloading the tab must not leave Twitch publishing. A route
  // change inside the app must not stop it, so this listens for the document
  // going away rather than for the component unmounting.
  useEffect(() => {
    stopRef.current = stopStream;

    const onHide = (): void => {
      pcRef.current?.close();
      pcRef.current = null;
      mediaRef.current?.getTracks().forEach((track) => track.stop());
      void fetch('/api/stream/whip', {
        method: 'DELETE',
        cache: 'no-store',
        keepalive: true,
      }).catch(() => undefined);
      void fetch('/api/stream/live', {
        method: 'POST',
        cache: 'no-store',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ live: false }),
      }).catch(() => undefined);
    };

    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [stopStream]);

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
      setMedia(next);

      const [video] = next.getVideoTracks();
      if (video) video.onended = () => void stopRef.current();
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

  const goLive = async (): Promise<void> => {
    const stream = mediaRef.current;
    if (!stream) {
      setError('Choose a screen or camera first.');
      return;
    }

    setBusy('live');
    setError(null);
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pcRef.current = pc;

    try {
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      preferH264(pc);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIce(pc, 3_000);

      const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
      const response = await fetch('/api/stream/whip', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/sdp' },
        body: sdp,
      });
      const answer = await response.text();
      if (!response.ok) {
        let reason = `Twitch refused the stream (HTTP ${response.status})`;
        try {
          const parsed = JSON.parse(answer) as { error?: string };
          if (parsed.error) reason = parsed.error;
        } catch {
          // A plain text body still carries the status.
        }
        throw new Error(reason);
      }

      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      setState(
        await request<StreamState>('/api/stream/live', {
          method: 'POST',
          body: JSON.stringify({ live: true }),
        }),
      );
      setState(
        await request<StreamState>('/api/stream/scene', {
          method: 'POST',
          body: JSON.stringify({ scene: 'live' }),
        }),
      );
      setNotice('You are live.');
    } catch (err) {
      pc.close();
      pcRef.current = null;
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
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

  const elapsedMs = state?.startedAt
    ? Math.max(0, now - new Date(state.startedAt).getTime())
    : 0;

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl">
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
            Go live from this browser, switch the scene and hand out the overlay
            links.
          </p>

          <a
            href="/api/stream/login"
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
      className="mx-auto max-w-5xl space-y-6"
    >
      <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[var(--radius-field)] bg-primary-soft text-primary">
              <FaBroadcastTower className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold leading-tight tracking-[-0.02em] text-base-content sm:text-3xl">
                Stream studio
              </h1>
              <p className="mt-1.5 text-sm text-base-content/60">
                {session.name || 'Signed in'}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex h-8 items-center rounded-full bg-field px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/60">
                  {ROLE_LABELS[session.role]}
                </span>
                <span
                  className={`inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs font-medium ${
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
                  {live ? 'Live' : 'Offline'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-field px-4 text-sm font-medium text-base-content/60 transition-colors hover:text-base-content"
          >
            <FaSignOutAlt className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </section>

      <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold text-base-content">Scene</h2>
          <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/40">
            Now: {state?.scene ?? 'starting'}
          </span>
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-base-content/55">
          The scene overlay at <code>/overlay/scene</code> follows this from any
          device, so a phone can switch the screen.
        </p>

        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          {SCENE_OPTIONS.map((option) => {
            const active = state?.scene === option.id;
            return (
              <motion.button
                key={option.id}
                type="button"
                aria-pressed={active}
                disabled={busy !== null}
                whileTap={reduce ? undefined : press}
                transition={spring}
                onClick={() => void chooseScene(option.id)}
                className={`relative overflow-hidden rounded-[var(--radius-field)] px-4 py-4 text-left transition-colors disabled:opacity-50 ${
                  active
                    ? 'text-primary-content'
                    : 'bg-field text-base-content/70 hover:text-base-content'
                }`}
              >
                {active ? (
                  <motion.span
                    layoutId="studio-scene"
                    transition={reduce ? { duration: 0 } : spring}
                    className="absolute inset-0 rounded-[var(--radius-field)] bg-primary"
                  />
                ) : null}
                <span className="relative block text-sm font-semibold">
                  {option.label}
                </span>
                <span
                  className={`relative mt-1 block text-[11px] leading-relaxed ${
                    active ? 'text-primary-content/70' : 'text-base-content/40'
                  }`}
                >
                  {option.hint}
                </span>
              </motion.button>
            );
          })}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {canBroadcast ? (
          <section className="min-w-0 rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-[var(--radius-field)] bg-primary-soft text-primary">
                <FaPlay className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-lg font-semibold text-base-content">
                  Go live
                </h2>
                <p className="text-xs text-base-content/50">
                  Send this browser's screen or camera to Twitch.
                </p>
              </div>
            </div>

            {role === 'owner' ? (
              <div className="mt-5 grid gap-3">
                <label className="grid gap-1.5">
                  <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-base-content/40">
                    Twitch stream key
                  </span>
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
                    className="w-full rounded-[14px] border-0 bg-field px-3.5 py-3 text-[15px] text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                  />
                  <span className="px-1 text-[11px] leading-relaxed text-base-content/40">
                    Twitch dashboard, Settings → Stream. It stays on the server
                    and never reaches this page.
                  </span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void saveKey()}
                    disabled={!keyDraft.trim() || busy !== null}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-content disabled:opacity-50"
                  >
                    <FaKey className="h-3.5 w-3.5" />
                    {busy === 'key' ? 'Saving…' : 'Save key'}
                  </button>
                  {keyInfo.configured ? (
                    <button
                      type="button"
                      onClick={() => void removeKey()}
                      disabled={busy !== null}
                      className="inline-flex h-10 items-center rounded-full bg-field px-4 text-sm font-medium text-base-content/60 transition-colors hover:text-base-content disabled:opacity-50"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="mt-5 grid gap-2">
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
                        live ||
                        busy !== null ||
                        (option.id === 'screen'
                          ? !canShareScreen
                          : !canUseCamera)
                      }
                      onClick={() => setSource(option.id)}
                      className={`flex h-9 flex-1 items-center justify-center gap-2 rounded-full text-xs font-semibold transition-colors disabled:opacity-50 ${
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

              {source === 'screen' && !canShareScreen ? (
                <p className="text-[11px] leading-relaxed text-base-content/40">
                  {embedded
                    ? 'Screen capture is blocked inside an embedded preview. Open the studio in its own browser tab, or use the camera.'
                    : 'This browser does not offer screen sharing. Use the camera, or open the studio in Chrome, Edge or Firefox.'}
                </p>
              ) : null}
              {source === 'camera' && !canUseCamera ? (
                <p className="text-[11px] leading-relaxed text-base-content/40">
                  This browser does not offer a camera here. Open the studio in
                  its own browser tab over HTTPS.
                </p>
              ) : null}

              <video
                ref={previewRef}
                muted
                autoPlay
                playsInline
                className={`aspect-video w-full rounded-[var(--radius-box)] bg-black object-contain ${
                  media ? '' : 'hidden'
                }`}
              />

              {!media ? (
                <button
                  type="button"
                  onClick={() => void capture()}
                  disabled={busy !== null || live}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-field px-5 text-sm font-semibold text-base-content/70 transition-colors hover:text-base-content disabled:opacity-50"
                >
                  <FaDesktop className="h-4 w-4" />
                  {busy === 'capture' ? 'Opening…' : 'Choose a source'}
                </button>
              ) : null}

              {live ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-2xl font-bold tabular-nums text-base-content">
                    {clock(elapsedMs)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void stopStream()}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-error px-5 text-sm font-semibold text-error-content"
                  >
                    <FaStop className="h-3.5 w-3.5" />
                    Stop stream
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void goLive()}
                  disabled={
                    !media ||
                    busy !== null ||
                    (role === 'owner' && !keyInfo.configured)
                  }
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content disabled:opacity-50"
                >
                  <FaPlay className="h-3.5 w-3.5" />
                  {busy === 'live' ? 'Going live…' : 'Go live'}
                </button>
              )}

              {role === 'owner' && !keyInfo.configured ? (
                <p className="text-[11px] leading-relaxed text-base-content/40">
                  Save your Twitch stream key to turn on the Go live button.
                </p>
              ) : null}
            </div>
          </section>
        ) : null}

        <section className="min-w-0 rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-[var(--radius-field)] bg-primary-soft text-primary">
              <FaLink className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-base-content">
                Overlays
              </h2>
              <p className="text-xs text-base-content/50">
                Add these to OBS as browser sources.
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-2">
            <CopyLink
              path="/overlay/scene"
              label="Scene"
              hint="Starting, live and break from one browser source."
              copied={copied}
              onCopy={(text, key) => void copy(text, key)}
            />
            <CopyLink
              path="/overlay/alerts"
              label="Alert box"
              hint="Donations, subs, follows and cheers."
              copied={copied}
              onCopy={(text, key) => void copy(text, key)}
            />
            <CopyLink
              path="/overlay/goal"
              label="Donation goal"
              hint="The bar, the amount raised and the target."
              copied={copied}
              onCopy={(text, key) => void copy(text, key)}
            />
            <CopyLink
              path="/overlay/subathon"
              label="Subathon clock"
              hint="The time left, counting down live."
              copied={copied}
              onCopy={(text, key) => void copy(text, key)}
            />
          </div>

          <button
            type="button"
            onClick={() => void sendTest()}
            disabled={busy !== null}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-field px-4 text-sm font-medium text-base-content/70 transition-colors hover:text-base-content disabled:opacity-50"
          >
            <FaBell className="h-3.5 w-3.5" />
            {busy === 'alert' ? 'Sending…' : 'Send test alert'}
          </button>
        </section>
      </div>

      {role === 'owner' ? (
        <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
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
            An invite opens this studio only. It never grants the admin console
            or the stream key.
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
            <p className="mt-4 text-sm text-base-content/45">No invites yet.</p>
          )}
        </section>
      ) : null}

      <Toasts items={toasts} onDismiss={dismissToast} />
    </motion.div>
  );
};

export default StudioPage;
