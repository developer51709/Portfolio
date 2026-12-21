/**
 * Live status for Niko, the Discord bot featured on the projects page.
 *
 * The public API at nikobot.cc exposes `/api/status` (runtime detail) and
 * `/api/botstats` (a smaller summary). Neither sends CORS headers, so the
 * browser cannot call them from nyxen.dev directly; this route fetches both
 * server-side and returns only the handful of values the card displays. Host
 * internals, shard records, cog lists and maintenance detail stay here.
 *
 * The upstream sits behind Cloudflare and may challenge requests from a
 * datacenter, so an unreachable API is a normal answer (`available: false`)
 * rather than an error page. The card then falls back to GitHub repository data.
 */
import { json } from '../http/response.ts';

const STATUS_URL = 'https://nikobot.cc/api/status';
const BOTSTATS_URL = 'https://nikobot.cc/api/botstats';
const TIMEOUT_MS = 8_000;
const UNAVAILABLE = 'Live bot stats aren’t available right now.';

type JsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): JsonRecord =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};

/** Non-negative finite number, or null when the field is missing/odd. */
const positive = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

const bool = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : null;

async function fetchJson(url: string): Promise<JsonRecord> {
  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
      'user-agent': 'nyxen-site/1.0 (+https://nyxen.dev)',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const type = response.headers.get('content-type') ?? '';
  if (!/application\/json/i.test(type)) {
    // Cloudflare's challenge page is HTML with a 200 or 403; either way it is
    // not data and must not be cached as if it were.
    throw new Error(`unexpected ${type || 'non-JSON'} response`);
  }

  const body = (await response.json()) as unknown;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('unexpected JSON shape');
  }
  return body as JsonRecord;
}

/** Only Discord's CDN is accepted as an avatar source. */
const discordAvatar = (value: unknown): string | null => {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== 'https:' ||
      (host !== 'cdn.discordapp.com' && !host.endsWith('.discordapp.com'))
    ) {
      return null;
    }
    // The card shows this at 56px; ask Discord for a small rendition instead of
    // the 1024px original the API advertises.
    url.searchParams.set('size', '160');
    return url.toString();
  } catch {
    return null;
  }
};

export interface NikoPayload {
  available: boolean;
  name: string | null;
  version: string | null;
  ready: boolean | null;
  online: boolean | null;
  guilds: number | null;
  users: number | null;
  commands: number | null;
  latencyMs: number | null;
  uptimeSeconds: number | null;
  shards: number | null;
  cogs: number | null;
  lavalinkNodes: number | null;
  avatarUrl: string | null;
  fetchedAt: string;
  error?: string;
}

const noStore = { 'cache-control': 'no-store' };

const unavailable = (): Response =>
  json(
    {
      available: false,
      name: null,
      version: null,
      ready: null,
      online: null,
      guilds: null,
      users: null,
      commands: null,
      latencyMs: null,
      uptimeSeconds: null,
      shards: null,
      cogs: null,
      lavalinkNodes: null,
      avatarUrl: null,
      fetchedAt: new Date().toISOString(),
      error: UNAVAILABLE,
    },
    { headers: noStore },
  );

export default async function niko(): Promise<Response> {
  const [statusResult, statsResult] = await Promise.allSettled([
    fetchJson(STATUS_URL),
    fetchJson(BOTSTATS_URL),
  ]);

  const status =
    statusResult.status === 'fulfilled' ? statusResult.value : null;
  const stats = statsResult.status === 'fulfilled' ? statsResult.value : null;

  if (!status && !stats) {
    const reasons = [statusResult, statsResult]
      .map((result) =>
        result.status === 'rejected' ? (result.reason as Error).message : 'ok',
      )
      .join('; ');
    console.warn(`niko: live status unavailable (${reasons})`);
    return unavailable();
  }

  const bot = asRecord(status?.bot);
  const cogs = asRecord(status?.cog_counts);
  const lavalink = asRecord(status?.lavalink);
  const summary = asRecord(stats);

  // Prefer the richer status payload, then the summary endpoint, then work the
  // uptime out from the timestamp botstats provides.
  const startedAt = text(summary.uptime_since);
  // botstats sends a timezone-less timestamp; parse it as UTC rather than in
  // whatever timezone the host happens to run in.
  const startedAtIso = startedAt
    ? /(?:z|[+-]\d{2}:?\d{2})$/i.test(startedAt)
      ? startedAt
      : `${startedAt}Z`
    : null;
  const startedAtMs = startedAtIso ? Date.parse(startedAtIso) : Number.NaN;
  const uptimeSeconds =
    positive(bot.uptime_seconds) ??
    (Number.isFinite(startedAtMs)
      ? Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000))
      : null);

  const payload: NikoPayload = {
    available: true,
    name: text(bot.name) ?? 'Niko',
    version: text(bot.version) ?? text(summary.version),
    ready: bool(bot.ready),
    online: bool(status?.online),
    guilds: positive(bot.guild_count) ?? positive(summary.guild_count),
    users: positive(bot.user_count) ?? positive(summary.user_count),
    commands: positive(bot.command_count) ?? positive(summary.command_count),
    latencyMs: positive(bot.latency_ms),
    uptimeSeconds,
    shards: positive(status?.shard_count),
    cogs: positive(cogs.loaded),
    lavalinkNodes: positive(lavalink.connected),
    avatarUrl: discordAvatar(bot.avatar_url),
    fetchedAt: new Date().toISOString(),
  };

  return json(payload, { headers: noStore });
}
