/**
 * The Twitch stream state: what the overlay shows and what the donation page
 * counts.
 *
 * Twitch itself is only half of this. The site owns the numbers an overlay
 * needs — the donation goal, the subathon clock, the alert feed — so they live
 * on the VM's disk next to the invoices and the settings, and every visitor of
 * an overlay reads the same snapshot. Events are appended by donations the
 * gateway confirms, by the Twitch EventSub socket, and by the owner's test
 * button, and each one credits the goal and the subathon clock once.
 */
import path from 'node:path';
import { HttpError } from './http/response.ts';
import type { TwitchSettings } from './settings.ts';
import { JsonStore } from './store.ts';

export const TWITCH_EVENT_KINDS = [
  'donation',
  'sub',
  'follow',
  'cheer',
  'test',
] as const;
export type TwitchEventKind = (typeof TWITCH_EVENT_KINDS)[number];

/** One alert the overlay pops, newest last. */
export interface TwitchEvent {
  /** Increases with every event, so an overlay can show only what is new. */
  id: number;
  kind: TwitchEventKind;
  /** Who did it; empty for a test alert. */
  name: string;
  /** Money for a donation, in USD; 0 for anything else. */
  amount: number;
  message: string;
  /** Subathon time this event added, in seconds. */
  seconds: number;
  at: string;
}

interface PendingDonation {
  amount: number;
  name: string;
  message: string;
  createdAt: string;
  credited: boolean;
}

interface TwitchData {
  /** Donations credited toward the goal, in USD. */
  raised: number;
  /** Subathon seconds added by events so far. */
  bonusSeconds: number;
  nextEventId: number;
  /** Newest first, capped at KEEP_EVENTS. */
  events: TwitchEvent[];
  /** Checkouts waiting for the gateway, keyed by its tracking id. */
  pending: Record<string, PendingDonation>;
}

const KEEP_EVENTS = 30;
const MAX_PENDING = 200;

/**
 * Time each Twitch event adds to the subathon, in seconds. They are fixed so
 * the admin page can list them; a donation adds its own dollars through the
 * configured seconds-per-dollar rate.
 */
export const TWITCH_SECONDS: Record<string, number> = {
  sub: 300,
  resub: 300,
  gift: 300,
  follow: 60,
  cheer: 1,
};

const stores = new Map<string, JsonStore<TwitchData>>();

function storeFor(dataDir: string): JsonStore<TwitchData> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore<TwitchData>(path.join(dataDir, 'twitch.json'), {
      raised: 0,
      bonusSeconds: 0,
      nextEventId: 1,
      events: [],
      pending: {},
    });
    stores.set(dataDir, store);
  }
  return store;
}

/** What an overlay or the donation page may see. */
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
  /** The stream screens and panels, so the overlays can draw them. */
  screens: TwitchSettings['screens'];
  now: string;
}

const round = (value: number): number => Math.round(value * 100) / 100;

export function buildTwitchState(
  settings: TwitchSettings,
  data: TwitchData,
  now = Date.now(),
): TwitchState {
  const target = settings.goal.target;
  const raised = round(data.raised);
  const endsAt = settings.subathon.endsAt
    ? new Date(settings.subathon.endsAt).getTime()
    : 0;
  const remaining =
    settings.subathon.enabled && endsAt > 0
      ? Math.max(0, endsAt + data.bonusSeconds * 1000 - now)
      : 0;

  return {
    channel: settings.channel,
    goal: {
      enabled: settings.goal.enabled,
      title: settings.goal.title,
      target,
      raised,
      percent:
        target > 0 ? Math.min(100, Math.round((raised / target) * 100)) : 0,
    },
    subathon: {
      enabled: settings.subathon.enabled,
      endsAt: settings.subathon.endsAt,
      remainingMs: remaining,
      bonusSeconds: data.bonusSeconds,
    },
    events: data.events,
    screens: settings.screens,
    now: new Date(now).toISOString(),
  };
}

export async function readTwitchState(
  dataDir: string,
  settings: TwitchSettings,
): Promise<TwitchState> {
  return buildTwitchState(settings, await storeFor(dataDir).read());
}

/** Seconds a donation of this size adds to the subathon. */
const donationSeconds = (settings: TwitchSettings, amount: number): number =>
  Math.round(amount * Math.max(0, settings.subathon.bonusSecondsPerDollar));

/**
 * Credit one event: add its money to the goal, its time to the subathon, and
 * put it first in the feed the overlays read.
 */
export async function recordEvent(
  dataDir: string,
  settings: TwitchSettings,
  input: {
    kind: TwitchEventKind;
    name: string;
    amount: number;
    message: string;
    seconds?: number;
  },
): Promise<TwitchEvent> {
  const amount = Number.isFinite(input.amount) ? Math.max(0, input.amount) : 0;
  const seconds =
    input.seconds !== undefined
      ? Math.max(0, Math.round(input.seconds))
      : input.kind === 'donation'
        ? donationSeconds(settings, amount)
        : 0;

  const data = await storeFor(dataDir).update((current) => {
    const event: TwitchEvent = {
      id: current.nextEventId,
      kind: input.kind,
      name: input.name.slice(0, 40),
      amount: round(amount),
      message: input.message.slice(0, 140),
      seconds,
      at: new Date().toISOString(),
    };
    return {
      ...current,
      nextEventId: current.nextEventId + 1,
      raised: current.raised + amount,
      bonusSeconds: current.bonusSeconds + seconds,
      events: [event, ...current.events].slice(0, KEEP_EVENTS),
    };
  });

  const created = data.events[0];
  if (!created) throw new HttpError(500, 'The event could not be stored');
  return created;
}

/** Remember a checkout the donation form started, so its callback is trusted. */
export async function addPendingDonation(
  dataDir: string,
  reference: string,
  donation: { amount: number; name: string; message: string },
): Promise<void> {
  await storeFor(dataDir).update((current) => {
    const pending = { ...current.pending };
    pending[reference] = {
      amount: donation.amount,
      name: donation.name,
      message: donation.message,
      createdAt: new Date().toISOString(),
      credited: false,
    };
    // Keep the map small: drop the oldest entries once it grows.
    const keys = Object.keys(pending);
    if (keys.length > MAX_PENDING) {
      for (const key of keys.slice(0, keys.length - MAX_PENDING)) {
        delete pending[key];
      }
    }
    return { ...current, pending };
  });
}

/**
 * Turn a confirmed checkout into an alert. Only a reference this server created
 * credits anything, and only once: a repeated callback is ignored.
 */
export async function creditDonation(
  dataDir: string,
  settings: TwitchSettings,
  reference: string,
): Promise<TwitchEvent | null> {
  const data = await storeFor(dataDir).read();
  const pending = data.pending[reference];
  if (!pending || pending.credited) return null;

  return storeFor(dataDir)
    .update((current) => {
      const entry = current.pending[reference];
      if (!entry || entry.credited) return current;
      return {
        ...current,
        pending: {
          ...current.pending,
          [reference]: { ...entry, credited: true },
        },
      };
    })
    .then(() =>
      recordEvent(dataDir, settings, {
        kind: 'donation',
        name: pending.name || 'Anonymous',
        amount: pending.amount,
        message: pending.message,
      }),
    );
}

/** Clear the counters when the owner starts a new goal or subathon. */
export async function resetTwitch(
  dataDir: string,
  reset: { goal?: boolean; subathon?: boolean },
): Promise<void> {
  await storeFor(dataDir).update((current) => ({
    ...current,
    raised: reset.goal ? 0 : current.raised,
    bonusSeconds: reset.subathon ? 0 : current.bonusSeconds,
  }));
}
