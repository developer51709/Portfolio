/**
 * JSON reads from an upstream that punishes impatience.
 *
 * Both listening APIs are third-party services we do not pay for, and both treat
 * bursts as abuse rather than a hint: ListenBrainz asks for no more than one call
 * a second and blocks the IP when ignored (a block looks like a dropped
 * connection, not a 429), while stats.fm revokes tokens and rate-limits callers.
 * So each client made here:
 *
 * - starts at most one call per `minSpacingMs`, however many requests arrive;
 * - lowers its own pace when a rate-limit budget runs low, and pauses until the
 *   window resets when it is spent;
 * - gives up (rather than retrying) on 429 and on dropped connections, waiting
 *   long enough for a rate-limit window to pass first, and stops calling at all
 *   after repeated failures;
 * - sends a `User-Agent` that identifies this site.
 *
 * State is per client and process-wide, because the limits are per address.
 */

export interface PacedJsonOptions {
  /** Log prefix, e.g. `listenbrainz-api`. */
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
  /** Header budget reported upstream (pacing tighter than the window). */
  let headerRemaining = Number.POSITIVE_INFINITY;
  let headerResetAt = 0;
  let lastPacingNotice = 0;

  const pathOf = (path: string) => path.split('?')[0];

  const windowFromHeaders = (headers: Headers): number => {
    const retryAfter = Number(headers.get('retry-after'));
    if (Number.isFinite(retryAfter) && retryAfter > 0)
      return retryAfter * 1_000;
    const resetIn = Number(headers.get('x-ratelimit-reset-in'));
    if (Number.isFinite(resetIn) && resetIn > 0) return resetIn * 1_000;
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (Number.isFinite(reset) && reset > 0) {
      return Math.max(0, reset * 1_000 - Date.now());
    }
    return minSpacing;
  };

  const pacingSpacing = (): number => {
    // With few calls left, spread them across the rest of the window so they
    // last until it resets instead of being spent in a burst.
    if (headerRemaining <= 0 || !Number.isFinite(headerRemaining)) {
      return minSpacing;
    }
    const left = Math.max(0, headerResetAt - Date.now());
    const spread = left / (headerRemaining + 1);
    return Math.max(minSpacing, Math.min(30_000, Math.ceil(spread)));
  };

  const readBudget = (headers: Headers) => {
    // Absent headers must not read as a spent budget (`Number(null)` is 0).
    const raw = headers.get('x-ratelimit-remaining');
    if (raw === null || raw.trim() === '') return;
    const remaining = Number(raw);
    if (!Number.isFinite(remaining)) return;
    headerRemaining = remaining;
    headerResetAt = Date.now() + windowFromHeaders(headers);
    const now = Date.now();
    if (remaining <= 2 && now - lastPacingNotice > 60_000) {
      lastPacingNotice = now;
      console.warn(
        `${options.label}: rate-limit budget low (${remaining} left, window resets in ${Math.round(windowFromHeaders(headers) / 1000)}s); slowing down`,
      );
    }
  };

  /**
   * Wait for this client's turn. Rejects instead of queueing when the upstream
   * has asked for a pause or has been failing, so a page request returns a
   * friendly error rather than sitting open for a minute.
   */
  async function takeSlot(): Promise<void> {
    // Spacing is worked out here, not when the previous call finished, so the
    // budget from the last response's headers applies to the very next call.
    const wait =
      Math.max(lastCallAt + pacingSpacing(), cooldownUntil) - Date.now();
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
   * budget, and both upstreams' guidance is to back off instead.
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
      readBudget(response.headers);

      if (response.status === 429) {
        // Pause for the window it asked for, not the backoff ramp.
        cooldownUntil =
          Date.now() +
          Math.max(windowFromHeaders(response.headers), minSpacing);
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
    headerRemaining = Number.POSITIVE_INFINITY;
    headerResetAt = 0;
    lastPacingNotice = 0;
  };

  return { getJson, reset };
}
