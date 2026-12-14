import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  FaBroadcastTower,
  FaCheck,
  FaClipboard,
  FaClock,
  FaLink,
  FaTwitch,
} from 'react-icons/fa';
import type { AdminPageProps } from './types';
import {
  Banner,
  Field,
  IconButton,
  PrimaryButton,
  SaveRow,
  Section,
  Toggle,
  api,
  inputClass,
  message,
} from './ui';
import { spring } from '../../utils/motion';

/** What `/api/admin/twitch/state` answers: the numbers the overlays show. */
interface StreamState {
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
  events: Array<{
    id: number;
    kind: string;
    name: string;
    amount: number;
    message: string;
    seconds: number;
    at: string;
  }>;
  now: string;
}

const OVERLAYS = [
  {
    id: 'alerts',
    label: 'Alert box',
    path: '/overlay/alerts',
    hint: 'Donations, subs, follows and cheers, one at a time.',
  },
  {
    id: 'goal',
    label: 'Donation goal',
    path: '/overlay/goal',
    hint: 'The bar, the amount raised and the target.',
  },
  {
    id: 'subathon',
    label: 'Subathon clock',
    path: '/overlay/subathon',
    hint: 'The time left, counting down live.',
  },
  {
    id: 'starting',
    label: 'Starting soon',
    path: '/overlay/starting',
    hint: 'The title, the note and the countdown to the start time.',
  },
  {
    id: 'brb',
    label: 'Be right back',
    path: '/overlay/brb',
    hint: 'The break screen, with its own title and note.',
  },
];

const EVENT_LABELS: Record<string, string> = {
  donation: 'Donation',
  sub: 'Sub',
  follow: 'Follow',
  cheer: 'Cheer',
  test: 'Test',
};

const money = (value: number): string =>
  `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(
    seconds,
  ).padStart(2, '0')}s`;
};

/** Twitch shows a channel panel as a 320 × 100 image with a link. */
const PANEL_WIDTH = 320;
const PANEL_HEIGHT = 100;

/** Break a line into at most two rows that fit the panel. */
const wrapText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  max: number,
): string[] => {
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = row ? `${row} ${word}` : word;
    if (row && ctx.measureText(next).width > max) {
      rows.push(row);
      row = word;
    } else {
      row = next;
    }
  }
  if (row) rows.push(row);
  return rows.slice(0, 2);
};

/**
 * One channel panel, drawn at the size Twitch shows it. Twitch has no way for
 * a site to add a panel, so the owner downloads the image and uploads it.
 */
const PanelPreview = ({ line }: { line: string }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState('');
  const [title, text, link] = line.split('|').map((part) => part.trim());

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const token = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;

    ctx.clearRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT);
    ctx.fillStyle = token('--color-base-200', '#1b1d24');
    ctx.fillRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT);

    ctx.fillStyle = token('--color-primary', '#b9c6ff');
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText((title || 'Panel').toUpperCase(), 16, 32);

    ctx.fillStyle = token('--color-base-content', '#e8e9ee');
    ctx.font = '500 15px ui-sans-serif, system-ui, sans-serif';
    wrapText(ctx, text || '', PANEL_WIDTH - 32).forEach((row, index) => {
      ctx.fillText(row, 16, 56 + index * 20);
    });

    setUrl(canvas.toDataURL('image/png'));
  }, [title, text]);

  const name =
    (title || 'panel')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'panel';

  return (
    <div className="grid gap-2">
      <canvas
        ref={canvasRef}
        width={PANEL_WIDTH}
        height={PANEL_HEIGHT}
        className="w-full rounded-[var(--radius-field)]"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] text-base-content/40">
          {link || 'No link'}
        </span>
        <a
          href={url}
          download={`${name}.png`}
          className="btn btn-ghost h-8 shrink-0 rounded-full px-3 text-xs"
        >
          Download PNG
        </a>
      </div>
    </div>
  );
};

/**
 * The Twitch page: the channel, the donation goal and the subathon clock the
 * overlays show, the overlay links to paste into OBS, and the webhook secret
 * that lets Twitch report subs, follows and cheers.
 *
 * The live panel reads the same state the overlays read, so the owner can see
 * what the stream shows without opening OBS.
 */
const TwitchPage = ({
  form,
  set,
  save,
  saving,
  savedAt,
  onExpired,
}: AdminPageProps) => {
  const reduce = useReducedMotion();
  const [state, setState] = useState<StreamState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [connection, setConnection] = useState<{
    connected: boolean;
    login: string;
  } | null>(null);

  useEffect(() => {
    void fetch('/api/admin/settings', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setConnection(data?.integrations?.twitch ?? null))
      .catch(() => setConnection(null));
  }, []);

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const webhookUrl = `${origin}/api/twitch/eventsub`;

  const loadState = useCallback(async () => {
    try {
      setState(await api<StreamState>('/api/admin/twitch/state'));
      setError(null);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    }
  }, [onExpired]);

  useEffect(() => {
    void loadState();
    const timer = window.setInterval(() => void loadState(), 5000);
    return () => window.clearInterval(timer);
  }, [loadState]);

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(
        () => setCopied((current) => (current === key ? null : current)),
        1600,
      );
    } catch {
      setError('The browser did not allow the copy. Select the link by hand.');
    }
  };

  const sendTest = async () => {
    setBusy('alert');
    setError(null);
    try {
      await api('/api/admin/twitch/alert', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'test',
          name: 'Test alert',
          amount: 0,
          message: 'This is a test alert',
        }),
      });
      await loadState();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const reset = async (kind: 'goal' | 'subathon') => {
    const question =
      kind === 'goal'
        ? 'Set the goal back to $0?'
        : 'Set the subathon clock back to its end time?';
    if (!window.confirm(question)) return;

    setBusy(kind);
    setError(null);
    try {
      await api('/api/admin/twitch/reset', {
        method: 'POST',
        body: JSON.stringify({ [kind]: true }),
      });
      await loadState();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const endsAt = form.twitchSubathonEndsAt
      ? new Date(form.twitchSubathonEndsAt)
      : null;
    const startsAt = form.twitchStartingAt
      ? new Date(form.twitchStartingAt)
      : null;

    void save({
      twitch: {
        channel: form.twitchChannel.trim(),
        goal: {
          enabled: form.twitchGoalEnabled,
          title: form.twitchGoalTitle.trim(),
          target: Number(form.twitchGoalTarget) || 0,
        },
        subathon: {
          enabled: form.twitchSubathonEnabled,
          endsAt:
            endsAt && !Number.isNaN(endsAt.getTime())
              ? endsAt.toISOString()
              : '',
          bonusSecondsPerDollar: Number(form.twitchBonusSeconds) || 0,
        },
        eventSubSecret: form.twitchEventSubSecret.trim(),
        screens: {
          starting: {
            title: form.twitchStartingTitle.trim(),
            message: form.twitchStartingMessage.trim(),
            startsAt:
              startsAt && !Number.isNaN(startsAt.getTime())
                ? startsAt.toISOString()
                : '',
          },
          brb: {
            title: form.twitchBrbTitle.trim(),
            message: form.twitchBrbMessage.trim(),
          },
          panels: form.twitchPanels
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 6),
        },
      },
    });
  };

  const lastEvent = state?.events[0];
  const panelLines = form.twitchPanels
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6);

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <Section
        icon={<FaTwitch className="w-5 h-5" />}
        title="Twitch connection"
        description="Sign in with the channel once. The client id and secret come from the server's environment."
      >
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-base-content/60">
            {connection?.connected
              ? `Connected to ${connection.login || 'your channel'}.`
              : 'Not connected yet. The live badge and the stream data need this.'}
          </p>
          <a
            href="/api/admin/twitch/login"
            className="btn btn-primary h-10 rounded-full"
          >
            <FaTwitch className="h-4 w-4" />
            {connection?.connected ? 'Reconnect' : 'Connect Twitch'}
          </a>
          {connection?.connected ? (
            <button
              type="button"
              onClick={async () => {
                setBusy('disconnect');
                try {
                  await api('/api/admin/twitch/disconnect', {
                    method: 'POST',
                  });
                  window.location.reload();
                } catch (err) {
                  if (!onExpired(err)) setError(message(err));
                } finally {
                  setBusy(null);
                }
              }}
              disabled={busy === 'disconnect'}
              className="btn btn-ghost h-10 rounded-full"
            >
              Disconnect
            </button>
          ) : null}
        </div>
      </Section>

      <Section
        icon={<FaBroadcastTower className="w-5 h-5" />}
        title="Stream screens"
        description="The starting soon screen and the break screen."
      >
        <div className="grid gap-4">
          <Field
            label="Starting soon title"
            value={form.twitchStartingTitle}
            placeholder="Starting soon"
            maxLength={60}
            onChange={(twitchStartingTitle) => set({ twitchStartingTitle })}
          />
          <Field
            label="Starting soon note"
            value={form.twitchStartingMessage}
            placeholder="Back in a few minutes"
            maxLength={140}
            onChange={(twitchStartingMessage) => set({ twitchStartingMessage })}
          />
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-widest text-base-content/40">
              Start time
            </span>
            <input
              type="datetime-local"
              value={form.twitchStartingAt}
              onChange={(event) =>
                set({ twitchStartingAt: event.target.value })
              }
              className={inputClass}
            />
          </label>
          <Field
            label="Break title"
            value={form.twitchBrbTitle}
            placeholder="Back in a moment"
            maxLength={60}
            onChange={(twitchBrbTitle) => set({ twitchBrbTitle })}
          />
          <Field
            label="Break note"
            value={form.twitchBrbMessage}
            placeholder="Getting a drink"
            maxLength={140}
            onChange={(twitchBrbMessage) => set({ twitchBrbMessage })}
          />

          <SaveRow
            saving={saving}
            savedAt={savedAt}
            label="Save stream screens"
          />
        </div>
      </Section>

      <Section
        icon={<FaLink className="w-5 h-5" />}
        title="Channel panels"
        description="The panels below your stream and in your About tab. Twitch takes them as images, so download each one and upload it there."
      >
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-widest text-base-content/40">
            One panel per line: Title | text | link
          </span>
          <textarea
            value={form.twitchPanels}
            onChange={(event) => set({ twitchPanels: event.target.value })}
            rows={4}
            placeholder={
              'Schedule | Every Friday at 8pm | https://twitch.tv/your_channel/schedule\nSocials | All links on the site | https://your-site.com'
            }
            className={`${inputClass} min-h-24 resize-y`}
          />
        </label>

        {panelLines.length > 0 ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {panelLines.map((line, index) => (
              <PanelPreview key={`${line}-${index}`} line={line} />
            ))}
          </div>
        ) : null}

        <p className="mt-3 text-xs leading-relaxed text-base-content/45">
          Twitch does not let a site add a panel for you. Download the image,
          then add it on{' '}
          <a
            href={`https://dashboard.twitch.tv/u/${
              form.twitchChannel || 'your_channel'
            }/content/channel`}
            target="_blank"
            rel="noreferrer"
            className="text-primary"
          >
            your channel page
          </a>{' '}
          and set the link on the panel.
        </p>

        <SaveRow
          saving={saving}
          savedAt={savedAt}
          label="Save channel panels"
        />
      </Section>

      <Section
        icon={<FaTwitch className="w-5 h-5" />}
        title="Channel and goal"
        description="The stream the site points at, and the donation bar the overlay shows."
      >
        <div className="grid gap-4">
          <Field
            label="Twitch channel"
            value={form.twitchChannel}
            placeholder="your_channel"
            hint="The login name, without the address."
            onChange={(twitchChannel) => set({ twitchChannel })}
          />
          <Toggle
            label="Show the donation goal"
            hint="The goal overlay and the donation page both read this."
            checked={form.twitchGoalEnabled}
            onChange={(twitchGoalEnabled) => set({ twitchGoalEnabled })}
          />
          <Field
            label="Goal title"
            value={form.twitchGoalTitle}
            placeholder="New microphone"
            maxLength={60}
            onChange={(twitchGoalTitle) => set({ twitchGoalTitle })}
          />
          <Field
            label="Goal target (USD)"
            value={form.twitchGoalTarget}
            inputMode="numeric"
            placeholder="250"
            hint="Donations add to the total until it reaches this."
            onChange={(twitchGoalTarget) => set({ twitchGoalTarget })}
          />
          <SaveRow
            saving={saving}
            savedAt={savedAt}
            label="Save channel and goal"
          />
        </div>
      </Section>

      <Section
        icon={<FaClock className="w-5 h-5" />}
        title="Subathon"
        description="A countdown that grows with every donation and sub."
      >
        <div className="grid gap-4">
          <Toggle
            label="Run a subathon clock"
            hint="The clock overlay counts down to the end below."
            checked={form.twitchSubathonEnabled}
            onChange={(twitchSubathonEnabled) => set({ twitchSubathonEnabled })}
          />
          <label className="grid gap-1.5">
            <span className="px-1 text-[13px] font-semibold text-base-content/65">
              End date and time
            </span>
            <input
              type="datetime-local"
              value={form.twitchSubathonEndsAt}
              onChange={(event) =>
                set({ twitchSubathonEndsAt: event.target.value })
              }
              className={inputClass}
            />
            <span className="px-1 text-[11px] leading-relaxed text-base-content/40">
              Donations and subs add time to this end.
            </span>
          </label>
          <Field
            label="Seconds added per dollar"
            value={form.twitchBonusSeconds}
            inputMode="numeric"
            placeholder="60"
            hint="60 means a $5 donation adds 5 minutes."
            onChange={(twitchBonusSeconds) => set({ twitchBonusSeconds })}
          />
          <SaveRow saving={saving} savedAt={savedAt} label="Save subathon" />
        </div>
      </Section>

      <Section
        icon={<FaLink className="w-5 h-5" />}
        title="Overlays"
        description="Add these to OBS as browser sources. The background is transparent."
      >
        <div className="grid gap-2">
          {OVERLAYS.map((overlay) => (
            <div
              key={overlay.id}
              className="flex items-center gap-3 rounded-[18px] bg-field p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-base-content">
                  {overlay.label}
                </p>
                <p className="mt-0.5 truncate text-xs text-base-content/45">
                  {origin}
                  {overlay.path}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-base-content/40">
                  {overlay.hint}
                </p>
              </div>
              <IconButton
                label={`Copy the ${overlay.label} link`}
                onClick={() =>
                  void copy(`${origin}${overlay.path}`, overlay.id)
                }
              >
                {copied === overlay.id ? (
                  <FaCheck className="h-3.5 w-3.5 text-success" />
                ) : (
                  <FaClipboard className="h-3.5 w-3.5" />
                )}
              </IconButton>
            </div>
          ))}
        </div>
        <p className="mt-3 rounded-[18px] bg-field px-4 py-3 text-xs leading-relaxed text-base-content/45">
          Use 1920 × 1080, and leave “Shutdown source when not visible” off so
          the overlay keeps its place between scenes.
        </p>
      </Section>

      <Section
        icon={<FaBroadcastTower className="w-5 h-5" />}
        title="Live controls"
        description="What the overlays are showing right now."
      >
        {error ? (
          <div className="mb-4">
            <Banner tone="error">{error}</Banner>
          </div>
        ) : null}

        {state ? (
          <div className="grid gap-3">
            <div className="rounded-[20px] bg-field p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Goal
                </span>
                <span className="text-sm font-semibold tabular-nums text-base-content">
                  {money(state.goal.raised)}
                  <span className="text-base-content/40">
                    {' '}
                    / {money(state.goal.target)}
                  </span>
                </span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-row">
                <motion.div
                  initial={false}
                  animate={{ width: `${state.goal.percent}%` }}
                  transition={reduce ? { duration: 0 } : spring}
                  className="h-full rounded-full bg-primary"
                />
              </div>
              <p className="mt-2 text-xs text-base-content/50">
                {state.goal.enabled
                  ? `${state.goal.percent}% of ${
                      state.goal.title || 'the goal'
                    }`
                  : 'The goal is hidden on the overlay.'}
              </p>
            </div>

            <div className="rounded-[20px] bg-field p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Subathon
                </span>
                <span className="text-sm font-semibold tabular-nums text-base-content">
                  {state.subathon.enabled
                    ? clock(state.subathon.remainingMs)
                    : 'Off'}
                </span>
              </div>
              <p className="mt-2 text-xs text-base-content/50">
                {state.subathon.bonusSeconds > 0
                  ? `${Math.round(
                      state.subathon.bonusSeconds / 60,
                    )} minutes added by events so far.`
                  : 'No time has been added yet.'}
              </p>
            </div>

            <div className="rounded-[20px] bg-field p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Last alert
                </span>
                <span className="text-xs text-base-content/40">
                  {lastEvent
                    ? new Date(lastEvent.at).toLocaleTimeString()
                    : 'None yet'}
                </span>
              </div>
              <p className="mt-2 text-sm text-base-content">
                {lastEvent
                  ? `${EVENT_LABELS[lastEvent.kind] ?? 'Event'} · ${
                      lastEvent.name || 'Anonymous'
                    }${lastEvent.amount > 0 ? ` · ${money(lastEvent.amount)}` : ''}`
                  : 'Send a test alert to check the overlay.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <PrimaryButton onClick={sendTest} disabled={busy !== null}>
                {busy === 'alert' ? 'Sending…' : 'Send test alert'}
              </PrimaryButton>
              <button
                type="button"
                onClick={() => void reset('goal')}
                disabled={busy !== null}
                className="h-11 rounded-full bg-field px-5 text-sm font-semibold text-base-content/70 transition-colors hover:bg-row disabled:opacity-50"
              >
                {busy === 'goal' ? 'Resetting…' : 'Reset goal'}
              </button>
              <button
                type="button"
                onClick={() => void reset('subathon')}
                disabled={busy !== null}
                className="h-11 rounded-full bg-field px-5 text-sm font-semibold text-base-content/70 transition-colors hover:bg-row disabled:opacity-50"
              >
                {busy === 'subathon' ? 'Resetting…' : 'Reset subathon'}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-base-content/50">Reading the stream…</p>
        )}
      </Section>

      <Section
        icon={<FaTwitch className="w-5 h-5" />}
        title="Twitch webhooks"
        description="Subs, gift subs, follows and cheers reach the site through EventSub."
      >
        <div className="grid gap-4">
          <Field
            label="EventSub secret"
            value={form.twitchEventSubSecret}
            placeholder="A long random string"
            hint="Paste the same secret into the Twitch developer console."
            onChange={(twitchEventSubSecret) => set({ twitchEventSubSecret })}
          />

          <div className="flex items-center gap-3 rounded-[18px] bg-field p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-base-content">
                Webhook address
              </p>
              <p className="mt-0.5 truncate text-xs text-base-content/45">
                {webhookUrl}
              </p>
            </div>
            <IconButton
              label="Copy the webhook address"
              onClick={() => void copy(webhookUrl, 'webhook')}
            >
              {copied === 'webhook' ? (
                <FaCheck className="h-3.5 w-3.5 text-success" />
              ) : (
                <FaClipboard className="h-3.5 w-3.5" />
              )}
            </IconButton>
          </div>

          <div className="rounded-[18px] bg-field px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Time each event adds
            </p>
            <ul className="mt-2 grid gap-1.5 text-xs text-base-content/55">
              <li className="flex justify-between gap-3">
                <span>Sub</span>
                <span className="tabular-nums">5 min</span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Resub</span>
                <span className="tabular-nums">5 min</span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Gift sub</span>
                <span className="tabular-nums">5 min each</span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Follow</span>
                <span className="tabular-nums">1 min</span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Cheer</span>
                <span className="tabular-nums">1 s per bit</span>
              </li>
            </ul>
          </div>

          <SaveRow
            saving={saving}
            savedAt={savedAt}
            label="Save webhook secret"
          />
        </div>
      </Section>
    </form>
  );
};

export default TwitchPage;
