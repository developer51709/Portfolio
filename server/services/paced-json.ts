/**
 * JSON reads from an upstream that punishes impatience.
 *
 * The listening API is a third-party service we do not pay for, and it treats
 * bursts as abuse rather than a hint: it rate-limits callers, and a client that
 * pushes through a limit can have its address blocked instead of being told to
 * slow down. So the client:
 *
 * - starts at most one call per `minSpacingMs`, however many requests arrive;
 * - gives up (rather than retrying) on 429 and on dropped connections, waiting
 *   as long as `Retry-After` asks (or backing off further each time), and stops
 *   calling at all after repeated failures;
 * - sends a `User-Agent` that identifies this site.
 *
 * State is per client and process-wide, because the limits are per address.
 */

export interface PacedJsonOptions {
  /** Log prefix, e.g. `statsfm-api`. */
  label: string;
  /** Base URL the paths are appended to. */
  api: string;
  /** Sent on every call; upstreams use it to identify (and contact) us. */
  userAgent: string;
  /** Smallest gap between two calls this client makes. */
  minSpacingMs?: number;
  maxCooldownMs?: number;
  maxConsecutiveFailures?: number;
}

export interface JsonResult {
  status: number;
  body: unknown;
  /** Why an `ok` response carried no usable JSON, for the log. */
  problem?: string;
}

export interface PacedJsonClient {
  getJson(path: string, headers?: Record<string, string>): Promise<JsonResult>;
  /** Test hook: forget pacing and failure state. */
  reset(): void;
}

/** Errors finish each live request quickly, so a stalled upstream can't hang a page. */
const CONNECT_TIMEOUT_MS = 8_000;
const BODY_TIMEOUT_MS = 8_000;
/** A single read may wait for a slot plus the request, but not forever. */
const REQUEST_DEADLINE_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Read a body with a deadline: a connection can go silent after the headers. */
async function readText(response: Response): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BODY_TIMEOUT_MS);
  try {
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      chunks.push(chunk);
      if (controller.signal.aborted) throw new Error('body timeout');
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

const errorCode = (cause: unknown): string => {
  const code = (cause as { code?: string } | null)?.code;
  return code ?? (cause as Error | null)?.message ?? 'unknown error';
};

export function createPacedJsonClient(
  options: PacedJsonOptions,
): PacedJsonClient {
  const minSpacing = options.minSpacingMs ?? 1_000;
  const maxCooldown = options.maxCooldownMs ?? 60_000;
  const maxFailures = options.maxConsecutiveFailures ?? 5;

  let lastCallAt = 0;
  let cooldownUntil = 0;
  let cooldownReason = '';
  let consecutiveFailures = 0;

  const pathOf = (path: string) => path.split('?')[0];

  /** `Retry-After` in milliseconds, when the upstream sends a usable one. */
  const retryAfter = (headers: Headers): number => {
    const raw = headers.get('retry-after');
    if (raw === null || raw.trim() === '') return 0;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value * 1_000 : 0;
  };

  /**
   * Wait for this client's turn. Rejects instead of queueing when the upstream
   * has asked for a pause or has been failing, so a page request returns a
   * friendly error rather than sitting open for a minute.
   */
  async function takeSlot(): Promise<void> {
    const wait = Math.max(lastCallAt + minSpacing, cooldownUntil) - Date.now();
    if (wait > REQUEST_DEADLINE_MS) {
      throw new Error(
        `paused for ${Math.ceil(wait / 1000)}s (${cooldownReason || 'rate limit'})`,
      );
    }
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
  }

  const backOff = (reason: string) => {
    consecutiveFailures += 1;
    const cooldown = Math.min(
      maxCooldown,
      minSpacing * 2 ** consecutiveFailures,
    );
    cooldownUntil = Math.max(cooldownUntil, Date.now() + cooldown);
    cooldownReason = reason;
    console.warn(
      `${options.label}: ${reason}; pausing calls for ${Math.round(cooldown / 1000)}s`,
    );
  };

  const recovered = () => {
    if (consecutiveFailures > 0) {
      console.warn(`${options.label}: calls are succeeding again`);
      consecutiveFailures = 0;
    }
    cooldownUntil = 0;
    cooldownReason = '';
  };

  /**
   * One GET of JSON. Never retries: a retry is another call against the same
   * limit, and stats.fm's guidance is to back off instead.
   */
  const getJson = async (
    path: string,
    headers: Record<string, string> = {},
  ): Promise<JsonResult> => {
    if (consecutiveFailures >= maxFailures) {
      return {
        status: 0,
        body: null,
        problem: `paused after ${consecutiveFailures} failed calls (${cooldownReason})`,
      };
    }

    try {
      await takeSlot();
    } catch (error) {
      return { status: 0, body: null, problem: (error as Error).message };
    }

    try {
      const response = await fetch(`${options.api}${path}`, {
        headers: {
          accept: 'application/json',
          'user-agent': options.userAgent,
          ...headers,
        },
        signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      });
      if (response.status === 429) {
        // Pause for as long as it asked, not for the backoff ramp.
        cooldownUntil =
          Date.now() + Math.max(retryAfter(response.headers), minSpacing);
        cooldownReason = 'rate limited (429)';
        consecutiveFailures += 1;
        console.warn(
          `${options.label}: 429 from ${pathOf(path)}; pausing for ${Math.round((cooldownUntil - Date.now()) / 1000)}s`,
        );
        return { status: 429, body: null };
      }
      if (!response.ok) {
        recovered();
        return { status: response.status, body: null };
      }

      recovered();
      // 204 and an empty body both mean "nothing to report" for stats endpoints.
      if (!response.body) return { status: response.status, body: null };
      const text = await readText(response);
      if (!text.trim()) return { status: response.status, body: null };
      try {
        return { status: response.status, body: JSON.parse(text) };
      } catch {
        return {
          status: response.status,
          body: null,
          problem: `body is not JSON (${text.slice(0, 40).replace(/\s+/g, ' ') || 'empty'})`,
        };
      }
    } catch (error) {
      const cause = (error as Error).cause ?? error;
      backOff(`request failed (${errorCode(cause)})`);
      return {
        status: 0,
        body: null,
        problem: `request failed (${errorCode(cause)})`,
      };
    }
  };

  const reset = () => {
    lastCallAt = 0;
    cooldownUntil = 0;
    cooldownReason = '';
    consecutiveFailures = 0;
  };

  return { getJson, reset };
}
