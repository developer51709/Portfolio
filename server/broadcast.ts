/**
 * The server-side broadcast: a headless browser on the VM owns the Twitch WHIP
 * connection for the whole show.
 *
 * The studio tab only captures a screen or camera and hands the capture to this
 * page over WebRTC. The page draws the same 1920 x 1080 stage the studio used
 * to draw (capture plus covers, alert box, goal bar and subathon clock) and
 * publishes it to Twitch, so the overlays keep their full design and animation
 * even while the studio page is reloading, closed or in another tab.
 *
 * Because the Twitch connection lives here, the stream goes on when the studio
 * tab goes away; it keeps sending the cover or the overlays on a dark frame
 * until the studio attaches a capture again. The browser only runs while a
 * broadcast is on, so it costs no memory when the studio is offline.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Config } from './config.ts';
import { setStreamLive, setStreamScene } from './stream.ts';

/** Who sent a signalling message: the studio tab or the broadcast page. */
export type SignalSide = 'studio' | 'page';

export interface BroadcastStatus {
  active: boolean;
  /** True once the broadcast page is connected to Twitch. */
  publishing: boolean;
  /** True while the studio's capture is part of the broadcast picture. */
  source: boolean;
  startedAt: string | null;
  error: string;
}

export interface BroadcastManager {
  status(): BroadcastStatus;
  start(): Promise<BroadcastStatus>;
  stop(): Promise<BroadcastStatus>;
  report(input: {
    publishing?: boolean;
    source?: boolean;
    error?: string;
  }): Promise<BroadcastStatus>;
  /** True when the Authorization header carries the current page token. */
  authorized(header: string | null): boolean;
  /** Remember Twitch's WHIP session so stopping can close it. */
  setWhip(resource: string, key: string): void;
  /** Close Twitch's WHIP session, if one is open. */
  closeWhip(): Promise<void>;
  postSignal(from: SignalSide, data: unknown): number;
  readSignal(
    to: SignalSide,
    after: number,
  ): Array<{ seq: number; data: unknown }>;
  signalSeq(): number;
  /** Stop the browser and the Twitch session on server shutdown. */
  shutdown(): void;
}

/** Where the service installer puts chrome-headless-shell. */
const BROWSER_CANDIDATES = [
  '/usr/local/lib/chrome-headless-shell/chrome-headless-shell',
  '/usr/local/bin/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
];

const findBrowser = (): string => {
  const override = process.env.BROADCAST_BROWSER?.trim();
  if (override) return override;
  return BROWSER_CANDIDATES.find((candidate) => existsSync(candidate)) ?? '';
};

/** Keep the newest few lines of the browser's error output for the studio. */
const LOG_LINES = 12;
/** Messages kept per side; a fresh offer only needs the last few. */
const QUEUE_LIMIT = 30;
/** Restarts allowed inside one broadcast before it is given up. */
const MAX_RESTARTS = 3;

export function createBroadcast(
  config: Config,
  log: (message: string, extra?: Record<string, unknown>) => void,
): BroadcastManager {
  let child: ChildProcess | null = null;
  let token = '';
  let active = false;
  let publishing = false;
  let source = false;
  let startedAt: string | null = null;
  let error = '';
  let stopping = false;
  let restarts = 0;
  let whip: { resource: string; key: string } | null = null;
  let seq = 0;
  let browserLog: string[] = [];
  const queues: Record<SignalSide, Array<{ seq: number; data: unknown }>> = {
    studio: [],
    page: [],
  };

  const status = (): BroadcastStatus => ({
    active,
    publishing,
    source,
    startedAt,
    error,
  });

  const clearQueues = (): void => {
    queues.studio.length = 0;
    queues.page.length = 0;
  };

  /** Kill the browser and its renderer; detached spawn makes it a group. */
  const endChild = (proc: ChildProcess, signal: NodeJS.Signals): void => {
    const pid = proc.pid;
    if (!pid) return;
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {
        // The process already exited.
      }
    }
  };

  const closeWhip = async (): Promise<void> => {
    const session = whip;
    whip = null;
    if (!session?.resource) return;
    try {
      await fetch(session.resource, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${session.key}` },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      // Twitch ends the session when the media stops; best effort is enough.
    }
  };

  /** Give up the broadcast after a failure the studio should hear about. */
  const fail = (message: string): void => {
    if (!active && !child) {
      error = message;
      return;
    }
    log('broadcast failed', { error: message });
    error = message;
    active = false;
    publishing = false;
    source = false;
    token = '';
    clearQueues();
    const proc = child;
    child = null;
    if (proc) endChild(proc, 'SIGKILL');
    void closeWhip();
    void setStreamLive(config.dataDir, false).catch(() => undefined);
  };

  const spawnBrowser = (): void => {
    const browser = findBrowser();
    if (!browser) {
      fail(
        'The stream browser is not installed on this server. Run service/setup.sh to install chrome-headless-shell.',
      );
      return;
    }
    // The browser profile is scratch space, not app data.
    const profile = path.join(tmpdir(), 'nyxen-broadcast-profile');
    try {
      mkdirSync(profile, { recursive: true });
    } catch {
      // The browser reports an unusable profile on its own.
    }
    // chrome-headless-shell is headless already; another Chromium needs the flag.
    const headless = /headless-shell/.test(path.basename(browser))
      ? []
      : ['--headless=new'];
    const args = [
      ...headless,
      '--no-sandbox',
      '--disable-gpu',
      '--no-zygote',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
      '--disable-extensions',
      '--disable-component-update',
      '--disable-background-networking',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      // Low-end mode keeps Chrome's internal caches small: drawing a live
      // video into the canvas stays near 100 MB of engine memory instead of
      // filling a 500 MB cache. Picture size and frame rate do not change.
      '--enable-low-end-device-mode',
      '--window-size=320,180',
      '--js-flags=--max-old-space-size=128',
      `--user-data-dir=${profile}`,
      `http://127.0.0.1:${config.port}/broadcast?token=${token}`,
    ];
    log('broadcast browser starting', { browser });
    browserLog = [];
    const proc = spawn(browser, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: process.env,
      detached: true,
    });
    child = proc;
    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        const text = line.trim();
        if (!text) continue;
        browserLog.push(text.slice(0, 300));
        if (browserLog.length > LOG_LINES) browserLog.shift();
      }
    });
    proc.on('error', (err: Error) => {
      if (child !== proc) return;
      child = null;
      fail(`The stream browser could not start: ${err.message}`);
    });
    proc.on('exit', (code, signal) => {
      if (child !== proc) return;
      child = null;
      if (stopping || !active) return;
      log('broadcast browser exited', { code, signal });
      if (restarts < MAX_RESTARTS) {
        restarts += 1;
        token = randomBytes(24).toString('base64url');
        publishing = false;
        source = false;
        clearQueues();
        spawnBrowser();
        return;
      }
      const last = browserLog[browserLog.length - 1];
      fail(
        last
          ? `The stream browser stopped unexpectedly: ${last}`
          : 'The stream browser stopped unexpectedly. Press Go live to start again.',
      );
    });
  };

  const start = async (): Promise<BroadcastStatus> => {
    if (active && child) return status();
    stopping = false;
    restarts = 0;
    active = true;
    publishing = false;
    source = false;
    error = '';
    startedAt = new Date().toISOString();
    token = randomBytes(24).toString('base64url');
    clearQueues();
    spawnBrowser();
    return status();
  };

  const stop = async (): Promise<BroadcastStatus> => {
    stopping = true;
    active = false;
    publishing = false;
    source = false;
    token = '';
    error = '';
    startedAt = null;
    const proc = child;
    child = null;
    if (proc) {
      endChild(proc, 'SIGTERM');
      setTimeout(() => endChild(proc, 'SIGKILL'), 1_500).unref();
    }
    clearQueues();
    await closeWhip();
    await setStreamLive(config.dataDir, false).catch(() => undefined);
    stopping = false;
    return status();
  };

  const report = async (input: {
    publishing?: boolean;
    source?: boolean;
    error?: string;
  }): Promise<BroadcastStatus> => {
    if (!active) {
      if (input.error) error = input.error;
      return status();
    }
    if (typeof input.source === 'boolean') source = input.source;
    if (input.error) {
      fail(input.error);
      return status();
    }
    if (input.publishing === true && !publishing) {
      publishing = true;
      error = '';
      if (!startedAt) startedAt = new Date().toISOString();
      await setStreamLive(config.dataDir, true).catch(() => undefined);
      await setStreamScene(config.dataDir, 'live').catch(() => undefined);
      log('broadcast publishing', { startedAt });
    } else if (input.publishing === false) {
      publishing = false;
    }
    return status();
  };

  const authorized = (header: string | null): boolean => {
    if (!token || !header) return false;
    const value = header.replace(/^Bearer\s+/i, '').trim();
    const given = Buffer.from(value);
    const expected = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const postSignal = (from: SignalSide, data: unknown): number => {
    const to: SignalSide = from === 'studio' ? 'page' : 'studio';
    seq += 1;
    const entry = { seq, data };
    const queue = queues[to];
    queue.push(entry);
    if (queue.length > QUEUE_LIMIT) queue.shift();
    return seq;
  };

  const readSignal = (
    to: SignalSide,
    after: number,
  ): Array<{ seq: number; data: unknown }> =>
    queues[to].filter((entry) => entry.seq > after);

  return {
    status,
    start,
    stop,
    report,
    authorized,
    setWhip: (resource, key) => {
      whip = { resource, key };
    },
    closeWhip,
    postSignal,
    readSignal,
    signalSeq: () => seq,
    shutdown: () => {
      stopping = true;
      active = false;
      publishing = false;
      token = '';
      const proc = child;
      child = null;
      if (proc) endChild(proc, 'SIGKILL');
      void closeWhip();
    },
  };
}
