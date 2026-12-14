import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FaClock, FaHeart, FaLock, FaTwitch } from 'react-icons/fa';
import { SiBitcoin } from 'react-icons/si';
import { fadeUp, press, softSpring, spring } from '../../utils/motion';

/** What `/api/twitch/state` sends; the overlays read the same shape. */
interface TwitchState {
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
    kind: 'donation' | 'sub' | 'follow' | 'cheer' | 'test';
    name: string;
    amount: number;
    message: string;
    seconds: number;
    at: string;
  }>;
  now: string;
}

const PRESET_AMOUNTS = [3, 5, 10, 25];
const POLL_MS = 5_000;

const formatMoney = (value: number): string =>
  Number.isFinite(value) && value > 0
    ? `$${value.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`
    : '$0';

/** `2d 04:12:09`, or `04:12:09` under a day. */
const formatClock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
};

/** The subathon time one event added, in words. */
const formatBonus = (seconds: number): string => {
  if (seconds <= 0) return '';
  if (seconds < 60) return `+${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `+${minutes}m` : `+${Math.round(minutes / 60)}h`;
};

const eventLine = (kind: TwitchState['events'][number]['kind']): string => {
  switch (kind) {
    case 'donation':
      return 'donated';
    case 'sub':
      return 'subscribed';
    case 'follow':
      return 'followed';
    case 'cheer':
      return 'cheered';
    default:
      return 'sent an alert';
  }
};

/** What `/api/twitch/live` sends: the channel's status from Twitch. */
interface TwitchLive {
  connected: boolean;
  live: boolean;
  channel: string;
  title: string;
  game: string;
  viewers: number;
  startedAt: string | null;
}

/** The live badge follows Twitch, so it asks less often than the goal. */
const LIVE_POLL_MS = 30_000;

function useTwitchLive(): TwitchLive | null {
  const [live, setLive] = useState<TwitchLive | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const response = await fetch('/api/twitch/live', {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = (await response.json()) as TwitchLive;
        if (!cancelled) setLive(data);
      } catch {
        // Keep the last answer; the next poll tries again.
      }
    };

    void load();
    const timer = window.setInterval(load, LIVE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return live;
}

/**
 * The owner's one-time setup, shown on the page only to the signed-in owner.
 *
 * Twitch needs an application to read a channel's stream. The owner pastes its
 * client id and secret here, saves them, and connects the channel through
 * Twitch's own sign-in. The tokens stay on the server; this card only shows
 * whether the channel is connected.
 */
const TwitchSetup = ({ live }: { live: TwitchLive | null }) => {
  const [owner, setOwner] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const session = await fetch('/api/admin/session', {
          cache: 'no-store',
        }).then((r) => r.json());
        if (!session?.authenticated || cancelled) return;
        setOwner(true);

        const settings = await fetch('/api/admin/settings', {
          cache: 'no-store',
        }).then((r) => r.json());
        if (cancelled) return;
        setClientId(settings?.settings?.twitch?.clientId ?? '');
        setClientSecret(settings?.settings?.twitch?.clientSecret ?? '');
      } catch {
        // Not signed in, or the console is unavailable: show nothing.
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!owner) return null;

  const connect = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ twitch: { clientId, clientSecret } }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'The settings could not be saved');
      }
      window.location.href = '/api/admin/twitch/login';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setBusy(false);
    }
  };

  const disconnect = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await fetch('/api/admin/twitch/disconnect', { method: 'POST' });
      window.location.reload();
    } catch {
      setError('The channel could not be disconnected');
      setBusy(false);
    }
  };

  const redirect = `${window.location.origin}/api/twitch/callback`;

  return (
    <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-field)] bg-primary-soft">
          <FaTwitch className="text-base text-primary" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-base-content">
            Twitch connection
          </h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-base-content/60">
            {live?.connected
              ? `Connected to ${live.channel || 'your channel'}. The live badge and the stream data come from Twitch.`
              : 'Add your Twitch application, then connect the channel. The site reads the stream title, game and viewers with it.'}
          </p>
        </div>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-widest text-base-content/40">
            Client id
          </span>
          <input
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            placeholder="Twitch application client id"
            className="input"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-widest text-base-content/40">
            Client secret
          </span>
          <input
            value={clientSecret}
            onChange={(event) => setClientSecret(event.target.value)}
            placeholder="Twitch application client secret"
            type="password"
            className="input"
          />
        </label>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-base-content/45">
        Add this redirect URL to the Twitch application:{' '}
        <code className="text-base-content/70">{redirect}</code>
      </p>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-error">
          {error}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={connect}
          disabled={busy || !clientId || !clientSecret}
          className="btn btn-primary h-10 rounded-full"
        >
          <FaTwitch className="h-4 w-4" />
          {live?.connected ? 'Reconnect Twitch' : 'Connect Twitch'}
        </button>
        {live?.connected ? (
          <button
            type="button"
            onClick={disconnect}
            disabled={busy}
            className="btn btn-ghost h-10 rounded-full"
          >
            Disconnect
          </button>
        ) : null}
      </div>
    </section>
  );
};

/**
 * The Twitch donation page.
 *
 * It is the page the `twitch.` subdomain shows: the stream's donation goal, the
 * subathon clock and the last supporters, all read from `/api/twitch/state`,
 * plus the checkout that feeds them. A donation goes through the same OxaPay
 * flow as the sponsor popup, so the merchant key stays on the server; the
 * gateway's callback credits the goal and the overlays pick it up on their next
 * poll.
 */
const TwitchPage = () => {
  const [state, setState] = useState<TwitchState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [amount, setAmount] = useState<number>(5);
  const [customAmount, setCustomAmount] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useTwitchLive();
  const reduce = useReducedMotion();

  // The goal and the clock move on their own, so the page follows the server.
  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const response = await fetch('/api/twitch/state', {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = (await response.json()) as TwitchState;
        if (!cancelled) setState(data);
      } catch {
        // Keep the last snapshot; the next poll tries again.
      }
    };

    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // The countdown ticks locally between polls.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const customActive = customAmount.trim().length > 0;
  const effectiveAmount = customActive ? Number(customAmount) : amount;
  const amountIsValid =
    Number.isFinite(effectiveAmount) && effectiveAmount >= 1;
  const formatted = formatMoney(effectiveAmount);
  const highlight = reduce
    ? { duration: 0 }
    : { ...softSpring, layout: softSpring };

  const endsAt = state ? new Date(state.subathon.endsAt).getTime() : 0;
  const remainingMs =
    state && state.subathon.enabled && Number.isFinite(endsAt) && endsAt > 0
      ? Math.max(0, endsAt + state.subathon.bonusSeconds * 1000 - now)
      : 0;

  const supporters = (state?.events ?? [])
    .filter((event) => event.kind !== 'test')
    .slice(0, 5);

  const donate = async (): Promise<void> => {
    if (!amountIsValid || sending) return;
    setError(null);
    setSending(true);
    try {
      const response = await fetch('/api/twitch/donate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: effectiveAmount,
          name: name.trim(),
          message: message.trim(),
        }),
      });

      // The gateway may answer with plain text when it fails; never assume JSON.
      const raw = await response.text();
      let data: { paymentUrl?: string; error?: string } = {};
      try {
        data = JSON.parse(raw);
      } catch {
        data = { error: raw || 'The payment service is unavailable.' };
      }

      if (!response.ok || !data.paymentUrl) {
        throw new Error(
          data.error || `Failed to start payment (HTTP ${response.status})`,
        );
      }
      window.location.href = data.paymentUrl;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Something went wrong. Try again.',
      );
      setSending(false);
    }
  };

  return (
    <motion.div
      variants={fadeUp}
      initial={reduce ? false : 'hidden'}
      animate="show"
      className="mx-auto max-w-5xl space-y-6"
    >
      <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-field)] bg-primary-soft">
            <FaHeart className="text-lg text-primary" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold leading-tight tracking-[-0.02em] text-base-content sm:text-3xl">
              Support the stream
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-base-content/60">
              A one-time crypto donation. It goes to the stream goal and adds
              time to the subathon. No account and no subscription.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {state?.channel ? (
                <a
                  href={`https://twitch.tv/${state.channel}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-content"
                >
                  <FaTwitch className="h-4 w-4" />
                  twitch.tv/{state.channel}
                </a>
              ) : null}

              {live?.live ? (
                <span className="inline-flex h-10 items-center gap-2 rounded-full bg-error-soft px-4 text-sm font-medium text-error">
                  <span className="h-2 w-2 rounded-full bg-error" />
                  Live now
                  {live.viewers > 0
                    ? ` · ${live.viewers.toLocaleString('en-US')} watching`
                    : ''}
                </span>
              ) : live?.connected ? (
                <span className="inline-flex h-10 items-center gap-2 rounded-full bg-field px-4 text-sm text-base-content/60">
                  Offline
                </span>
              ) : null}
            </div>

            {live?.live && live.title ? (
              <p className="mt-3 text-sm leading-relaxed text-base-content/70">
                {live.title}
                {live.game ? (
                  <span className="text-base-content/45"> · {live.game}</span>
                ) : null}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <TwitchSetup live={live} />

      {state?.goal.enabled ? (
        <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold text-base-content">
              {state.goal.title || 'Stream goal'}
            </h2>
            <p className="text-sm tabular-nums text-base-content/60">
              <span className="font-semibold text-base-content">
                {formatMoney(state.goal.raised)}
              </span>{' '}
              / {formatMoney(state.goal.target)}
            </p>
          </div>

          <div className="mt-4 h-3 overflow-hidden rounded-full bg-field">
            <motion.div
              className="h-full rounded-full bg-primary"
              initial={false}
              animate={{ width: `${state.goal.percent}%` }}
              transition={reduce ? { duration: 0 } : softSpring}
            />
          </div>
          <p className="mt-2 text-[11px] uppercase tracking-wider text-base-content/40">
            {state.goal.percent}% of the goal
          </p>
        </section>
      ) : null}

      {state?.subathon.enabled ? (
        <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
          <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-base-content/40">
            <FaClock className="h-3 w-3" />
            Subathon
          </div>
          <p className="mt-2 text-3xl font-semibold tabular-nums tracking-[-0.02em] text-base-content sm:text-4xl">
            {remainingMs > 0 ? formatClock(remainingMs) : "Time's up"}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-base-content/60">
            Every dollar adds time to the clock. Subs, gift subs, follows and
            cheers add more.
          </p>
        </section>
      ) : null}

      <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-base-content">Donate</h2>
        <p className="mt-1 text-sm leading-relaxed text-base-content/60">
          Pick an amount. Your name and message show on the stream.
        </p>

        <div className="mt-5">
          <div className="mb-2 flex items-baseline justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-base-content/40">
              Amount
            </span>
            <span className="text-[11px] uppercase tracking-wider text-base-content/30">
              USD
            </span>
          </div>

          <div className="flex gap-1 rounded-full bg-field p-1">
            {PRESET_AMOUNTS.map((preset) => {
              const active = !customActive && amount === preset;
              return (
                <motion.button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmount(preset);
                    setCustomAmount('');
                  }}
                  aria-pressed={active}
                  whileTap={reduce ? undefined : press}
                  className={`relative flex-1 rounded-full py-3 text-sm font-medium transition-colors ${
                    active ? 'text-primary-content' : 'text-base-content/60'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="twitch-amount"
                      transition={highlight}
                      className="absolute inset-0 rounded-full bg-primary"
                    />
                  )}
                  <span className="relative z-10 tabular-nums">${preset}</span>
                </motion.button>
              );
            })}
          </div>

          <div className="relative mt-3">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm text-base-content/40">
              $
            </span>
            <input
              type="number"
              inputMode="decimal"
              min={1}
              step="any"
              value={customAmount}
              onChange={(event) => setCustomAmount(event.target.value)}
              placeholder="Custom amount"
              aria-label="Custom donation amount in USD"
              className={`input input-with-prefix ${
                customActive ? 'input-selected' : ''
              }`}
            />
          </div>

          <AnimatePresence initial={false}>
            {customActive && !amountIsValid ? (
              <motion.p
                key="amount-hint"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={reduce ? { duration: 0 } : spring}
                className="mt-2 text-[11px] text-error"
              >
                Enter at least $1.
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-base-content/40">
              Name
            </span>
            <input
              type="text"
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your name"
              className="input"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-base-content/40">
              Message
            </span>
            <input
              type="text"
              value={message}
              maxLength={140}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Say something"
              className="input"
            />
          </label>
        </div>

        <AnimatePresence initial={false}>
          {error ? (
            <motion.div
              key="donate-error"
              role="alert"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={reduce ? { duration: 0 } : spring}
              className="mt-4 rounded-[20px] bg-error-soft px-4 py-3 text-sm text-error"
            >
              {error}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <button
          type="button"
          onClick={() => void donate()}
          disabled={sending || !amountIsValid}
          className="btn btn-primary relative mt-5 h-12 w-full overflow-hidden"
        >
          {sending ? (
            <>
              <span className="loading loading-spinner loading-sm" />
              Opening checkout…
            </>
          ) : !amountIsValid ? (
            'Enter an amount'
          ) : (
            <>
              <SiBitcoin className="h-5 w-5" />
              Donate with crypto
              <motion.span
                layout
                transition={reduce ? { duration: 0 } : softSpring}
                className="relative ml-1 grid h-7 min-w-14 place-items-center overflow-hidden rounded-full bg-primary-content px-2.5 text-xs font-semibold tabular-nums text-primary"
              >
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.span
                    key={formatted}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={reduce ? { duration: 0 } : spring}
                    className="whitespace-nowrap"
                  >
                    {formatted}
                  </motion.span>
                </AnimatePresence>
              </motion.span>
            </>
          )}
        </button>

        <p className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-center text-[11px] leading-relaxed text-base-content/40">
          <FaLock className="h-3 w-3" />
          Secure checkout via OxaPay. Crypto payments are final.
        </p>
      </section>

      {supporters.length > 0 ? (
        <section className="rounded-[var(--radius-box)] bg-panel p-6 sm:p-8">
          <h2 className="text-lg font-semibold text-base-content">
            Recent supporters
          </h2>
          <ul className="mt-4 space-y-2">
            {supporters.map((event) => (
              <motion.li
                key={event.id}
                layout
                transition={reduce ? { duration: 0 } : spring}
                className="rounded-[calc(var(--radius-box)*0.6)] bg-row px-4 py-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-base-content">
                    {event.name || 'Anonymous'}
                    <span className="ml-1.5 text-xs font-normal text-base-content/50">
                      {eventLine(event.kind)}
                    </span>
                  </p>
                  <p className="text-xs tabular-nums text-base-content/50">
                    {event.kind === 'donation'
                      ? formatMoney(event.amount)
                      : formatBonus(event.seconds)}
                  </p>
                </div>
                {event.message ? (
                  <p className="mt-1 text-xs leading-relaxed text-base-content/60">
                    {event.message}
                  </p>
                ) : null}
              </motion.li>
            ))}
          </ul>
        </section>
      ) : null}
    </motion.div>
  );
};

export default TwitchPage;
