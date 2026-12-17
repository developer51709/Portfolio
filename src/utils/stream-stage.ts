/**
 * The broadcast picture: what actually goes to Twitch when the studio goes
 * live without OBS.
 *
 * A plain screen or camera capture carries no overlays: the OBS browser sources
 * are a separate page, so Twitch would show the raw desktop. This module draws
 * one 1920 x 1080 canvas each frame with the capture fitted inside it and the
 * same covers and overlays the site draws: the starting soon and break screens
 * with the site background, the alert box, the donation goal and the subathon
 * clock. The canvas is a MediaStream, so WebRTC sends the composited picture.
 *
 * The colours and sizes copy the theme and the DOM overlays, so what the studio
 * preview shows and what leaves the browser match.
 */
import { radiiPath, shapeRadii, SHAPE_CYCLE } from './shapes';

export type StageScene = 'starting' | 'live' | 'brb';

export interface StageOverlays {
  alerts: boolean;
  goal: boolean;
  subathon: boolean;
  chat: boolean;
}

export interface StageChatMessage {
  seq: number;
  id: string;
  user: string;
  name: string;
  text: string;
  color: string;
  mod: boolean;
  sub: boolean;
  broadcaster: boolean;
}

export interface StageTwitchEvent {
  id: number;
  kind: string;
  name: string;
  amount: number;
  message: string;
  seconds: number;
  at: string;
}

export interface StageTwitch {
  channel: string;
  goal: { enabled: boolean; title: string; target: number; raised: number };
  subathon: { enabled: boolean; remainingMs: number };
  events: StageTwitchEvent[];
  screens: {
    starting: { title: string; message: string; startsAt: string };
    brb: { title: string; message: string };
  };
}

export interface StageState {
  scene: StageScene;
  overlays: StageOverlays;
  twitch: StageTwitch | null;
  chat: StageChatMessage[];
}

export interface Stage {
  /** The 1920 x 1080 video track the peer connection sends. */
  stream: MediaStream;
  setState: (state: StageState) => void;
  stop: () => void;
}

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;

interface StageColors {
  bg: string;
  panel: string;
  field: string;
  text: string;
  primary: string;
  blobA: string;
  blobB: string;
}

const DEFAULT_COLORS: StageColors = {
  bg: '#101014',
  panel: '#121218',
  field: '#1f1f28',
  text: '#e7e7ec',
  primary: '#4f7cff',
  blobA: 'rgb(36, 46, 86)',
  blobB: 'rgb(47, 35, 55)',
};

type Rgb = [number, number, number];

const parseColor = (value: string): Rgb | null => {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((part) => part + part)
            .join('')
        : hex[1];
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ];
  }
  const rgb = value
    .trim()
    .match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
};

/** Mix one colour over another with the same weights CSS color-mix uses. */
const mixColor = (over: string, under: string, amount: number): string => {
  const top = parseColor(over);
  const bottom = parseColor(under);
  if (!top || !bottom) return over;
  const weight = Math.max(0, Math.min(1, amount));
  const channel = (i: 0 | 1 | 2): number =>
    Math.round(top[i] * weight + bottom[i] * (1 - weight));
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
};

/** Read the palette the site's appearance settings write onto the document. */
const readColors = (): StageColors => {
  const styles =
    typeof document === 'undefined'
      ? null
      : getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string): string =>
    styles?.getPropertyValue(name).trim() || fallback;
  const bg = token('--color-base-100', DEFAULT_COLORS.bg);
  const primaryContainer = token('--color-primary-container', '#2c3a70');
  const tertiaryContainer = token('--color-tertiary-container', '#3b2a45');
  return {
    bg,
    panel: token('--color-panel', DEFAULT_COLORS.panel),
    field: token('--color-field', DEFAULT_COLORS.field),
    text: token('--color-base-content', DEFAULT_COLORS.text),
    primary: token('--color-primary', DEFAULT_COLORS.primary),
    blobA: mixColor(primaryContainer, bg, 0.72),
    blobB: mixColor(tertiaryContainer, bg, 0.72),
  };
};

const FONT = '"Google Sans Flex", system-ui, sans-serif';
const font = (weight: number, size: number): string =>
  `${weight} ${size}px ${FONT}`;
const alpha = (color: string, value: number): string => {
  const rgb = parseColor(color);
  if (!rgb) return color;
  const opacity = Math.max(0, Math.min(1, value)).toFixed(3);
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${opacity})`;
};

const money = (value: number): string =>
  `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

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

const alertKicker = (event: StageTwitchEvent): string => {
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

const alertDetail = (event: StageTwitchEvent): string => {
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

/** Split text into lines no wider than `maxWidth` at the current font. */
const wrapText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] => {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines.slice(0, 4);
};

const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
};

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** Decelerating curve: quick to start, soft to settle. */
const easeOutCubic = (value: number): number => 1 - (1 - clamp01(value)) ** 3;

/** Slow at both ends, for a switch that turns on or off. */
const easeInOutCubic = (value: number): number => {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
};

/** A small overshoot, so an alert card pops into place. */
const easeOutBack = (value: number): number => {
  const t = clamp01(value);
  const c1 = 1.35;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

const fillPanel = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  x: number,
  y: number,
  width: number,
  height: number,
): void => {
  roundRect(ctx, x, y, width, height, 24);
  ctx.fillStyle = colors.panel;
  ctx.fill();
};

/** The site background shapes: two blobs that turn and slowly change shape. */
const HOLD_MS = 3600;
const MORPH_MS = 1400;

/** One morphing Material shape, at any size and speed. */
const drawMorphShape = (
  ctx: CanvasRenderingContext2D,
  options: {
    cx: number;
    cy: number;
    size: number;
    time: number;
    color: string;
    stroke?: string;
    lineWidth?: number;
    periodMs?: number;
    reverse?: boolean;
    delay?: number;
    offset?: number;
    holdMs?: number;
    morphMs?: number;
  },
): void => {
  const {
    cx,
    cy,
    size,
    time,
    color,
    stroke,
    lineWidth = 0,
    periodMs = 70000,
    reverse = false,
    delay = 0,
    offset = 0,
    holdMs = HOLD_MS,
    morphMs = MORPH_MS,
  } = options;
  const cycle = SHAPE_CYCLE.length;
  const span = holdMs + morphMs;
  const shifted = time + delay;
  const rawIndex = Math.floor(shifted / span);
  const index = ((rawIndex % cycle) + cycle) % cycle;
  const within = ((shifted % span) + span) % span;
  const progress =
    within < holdMs ? 0 : Math.min(1, (within - holdMs) / morphMs);
  const from = shapeRadii(SHAPE_CYCLE[(index + offset + cycle * 4) % cycle]);
  const to = shapeRadii(SHAPE_CYCLE[(index + 1 + offset + cycle * 4) % cycle]);
  const eased = 1 - (1 - progress) ** 3;
  const radii = from.map((value, i) => value + (to[i] - value) * eased);
  const path = new Path2D(radiiPath(radii));
  const angle =
    (((reverse ? -1 : 1) * (2 * Math.PI * time)) / periodMs) % (Math.PI * 2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(size / 1000, size / 1000);
  ctx.translate(-500, -500);
  ctx.fillStyle = color;
  ctx.fill(path);
  if (stroke && lineWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth * (1000 / size);
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }
  ctx.restore();
};

const drawBlob = (
  ctx: CanvasRenderingContext2D,
  time: number,
  options: {
    cx: number;
    cy: number;
    size: number;
    periodMs: number;
    reverse: boolean;
    color: string;
    delay: number;
    offset: number;
  },
): void => {
  drawMorphShape(ctx, { ...options, time });
};

const drawBackground = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  time: number,
): void => {
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Same place and size as the CSS blobs at 1920 x 1080: one peeks in from the
  // top right, one from the bottom left.
  drawBlob(ctx, time, {
    cx: 1780,
    cy: 90,
    size: 620,
    periodMs: 70000,
    reverse: false,
    color: colors.blobA,
    delay: 0,
    offset: 0,
  });
  drawBlob(ctx, time, {
    cx: 50,
    cy: 1050,
    size: 420,
    periodMs: 54000,
    reverse: true,
    color: colors.blobB,
    delay: 2400,
    offset: 3,
  });
};

/** The full-frame cover: starting soon or be right back. */
const drawCover = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  twitch: StageTwitch | null,
  scene: 'starting' | 'brb',
  time: number,
): void => {
  drawBackground(ctx, colors, time);

  const screen =
    scene === 'starting' ? twitch?.screens?.starting : twitch?.screens?.brb;
  const eyebrow = scene === 'starting' ? 'Stream' : 'Break';
  const title =
    screen?.title ||
    (scene === 'starting' ? 'Starting soon' : 'Back in a moment');
  const message = screen?.message ?? '';
  const footer = twitch?.channel ? `twitch.tv/${twitch.channel}` : '';

  let countdown = '';
  if (scene === 'starting' && twitch?.screens?.starting?.startsAt) {
    const target = new Date(twitch.screens.starting.startsAt).getTime();
    if (!Number.isNaN(target)) {
      const left = Math.max(0, target - Date.now());
      countdown = left > 0 ? `Starts in ${clock(left)}` : 'Starting now';
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Measure the block first, so the whole group sits in the middle.
  ctx.font = font(700, 96);
  const titleLines = wrapText(ctx, title, 1400);
  ctx.font = font(400, 32);
  const messageLines = message ? wrapText(ctx, message, 1100) : [];

  const badgeH = 44;
  const titleH = titleLines.length * 100;
  const messageH = messageLines.length > 0 ? 32 + messageLines.length * 50 : 0;
  const countdownH = countdown ? 48 + 64 : 0;
  const total = badgeH + 40 + titleH + messageH + countdownH;
  let y = (HEIGHT - total) / 2;

  // Eyebrow pill.
  ctx.font = font(600, 15);
  const eyebrowText = eyebrow.toUpperCase();
  const eyebrowW = ctx.measureText(eyebrowText).width + 44;
  roundRect(ctx, WIDTH / 2 - eyebrowW / 2, y, eyebrowW, badgeH, 22);
  ctx.fillStyle = mixColor(colors.primary, colors.bg, 0.16);
  ctx.fill();
  ctx.fillStyle = colors.primary;
  ctx.fillText(eyebrowText, WIDTH / 2, y + badgeH / 2 + 1);
  y += badgeH + 40;

  // Title.
  ctx.font = font(700, 96);
  ctx.fillStyle = colors.text;
  for (const line of titleLines) {
    ctx.fillText(line, WIDTH / 2, y + 50);
    y += 100;
  }

  // Note.
  if (messageLines.length > 0) {
    ctx.font = font(400, 32);
    ctx.fillStyle = alpha(colors.text, 0.65);
    y += 32;
    for (const line of messageLines) {
      ctx.fillText(line, WIDTH / 2, y + 25);
      y += 50;
    }
  }

  // Countdown.
  if (countdown) {
    ctx.font = font(600, 56);
    ctx.fillStyle = colors.text;
    ctx.fillText(countdown, WIDTH / 2, y + 48 + 32);
  }

  if (footer) {
    ctx.font = font(500, 20);
    ctx.fillStyle = alpha(colors.text, 0.4);
    ctx.fillText(footer, WIDTH / 2, HEIGHT - 64);
  }
};

/** The donation goal bar, the same panel /overlay/goal draws. */
const drawGoal = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  twitch: StageTwitch,
): void => {
  const { goal } = twitch;
  if (goal.target <= 0) return;

  const width = 640;
  const x = (WIDTH - width) / 2;
  const height = 196;
  const y = HEIGHT - 40 - height;
  const percent = Math.min(100, Math.max(0, (goal.raised / goal.target) * 100));

  fillPanel(ctx, colors, x, y, width, height);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = font(600, 11);
  ctx.fillStyle = alpha(colors.text, 0.45);
  ctx.fillText('DONATION GOAL', x + 24, y + 30);

  ctx.textAlign = 'right';
  ctx.font = font(400, 14);
  ctx.fillStyle = alpha(colors.text, 0.5);
  ctx.fillText(`${Math.round(percent)}%`, x + width - 24, y + 30);

  ctx.textAlign = 'left';
  ctx.font = font(600, 24);
  ctx.fillStyle = colors.text;
  ctx.fillText(goal.title || 'Stream goal', x + 24, y + 64);

  // Bar.
  roundRect(ctx, x + 24, y + 92, width - 48, 16, 8);
  ctx.fillStyle = colors.field;
  ctx.fill();
  if (percent > 0) {
    roundRect(ctx, x + 24, y + 92, ((width - 48) * percent) / 100, 16, 8);
    ctx.fillStyle = colors.primary;
    ctx.fill();
  }

  ctx.font = font(500, 14);
  ctx.fillStyle = colors.text;
  ctx.fillText(money(goal.raised), x + 24, y + 140);
  ctx.textAlign = 'right';
  ctx.fillStyle = alpha(colors.text, 0.5);
  ctx.fillText(`of ${money(goal.target)}`, x + width - 24, y + 140);
};

/** Chat lines and their draw colours, wrapped to the panel's inner width. */
interface ChatRun {
  text: string;
  color: string;
}

const wrapChatRuns = (
  ctx: CanvasRenderingContext2D,
  runs: ChatRun[],
  maxWidth: number,
  maxLines: number,
): ChatRun[][] => {
  const lines: ChatRun[][] = [];
  let line: ChatRun[] = [];
  let lineWidth = 0;

  const pushLine = (): void => {
    if (line.length > 0) lines.push(line);
    line = [];
    lineWidth = 0;
  };

  for (const run of runs) {
    const parts = run.text.split(/(\s+)/).filter((part) => part.length > 0);
    for (const part of parts) {
      const space = /^\s+$/.test(part);
      const width = ctx.measureText(part).width;
      if (space) {
        if (line.length === 0) continue;
        if (lineWidth + width > maxWidth) {
          pushLine();
          continue;
        }
      } else if (line.length > 0 && lineWidth + width > maxWidth) {
        pushLine();
      }
      const last = line[line.length - 1];
      if (last && last.color === run.color) last.text += part;
      else line.push({ text: part, color: run.color });
      lineWidth += width;
    }
  }
  pushLine();
  return lines.slice(0, maxLines);
};

const CHAT_WIDTH = 420;
const CHAT_X = 32;
const CHAT_Y = 32;
const CHAT_PAD = 16;
const CHAT_VISIBLE = 6;
const CHAT_MAX_LINES = 3;

/** The chat corner, in the top left as the studio preview places it. */
const drawChat = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  chat: StageChatMessage[],
  channel: string,
): void => {
  const recent = chat.slice(-CHAT_VISIBLE);
  ctx.save();
  ctx.font = font(500, 14);
  const innerWidth = CHAT_WIDTH - CHAT_PAD * 2;
  const laidOut = recent.map((message) => ({
    message,
    lines: wrapChatRuns(
      ctx,
      [
        {
          text: `${message.name || message.user}: `,
          color: message.color || alpha(colors.text, 0.9),
        },
        { text: message.text, color: alpha(colors.text, 0.8) },
      ],
      innerWidth,
      CHAT_MAX_LINES,
    ),
  }));
  const bodyHeight =
    laidOut.length === 0
      ? 20
      : laidOut.reduce((sum, item) => sum + item.lines.length * 20, 0) +
        (laidOut.length - 1) * 6;
  const headerHeight = 16;
  const height = CHAT_PAD * 2 + headerHeight + 10 + bodyHeight;
  const x = CHAT_X;
  const y = CHAT_Y;

  fillPanel(ctx, colors, x, y, CHAT_WIDTH, height);

  ctx.textBaseline = 'middle';
  ctx.font = font(600, 11);
  ctx.textAlign = 'left';
  ctx.fillStyle = alpha(colors.text, 0.45);
  ctx.fillText('CHAT', x + CHAT_PAD, y + CHAT_PAD + 8);
  if (channel) {
    ctx.textAlign = 'right';
    ctx.fillStyle = alpha(colors.text, 0.35);
    ctx.fillText(`#${channel}`, x + CHAT_WIDTH - CHAT_PAD, y + CHAT_PAD + 8);
  }

  let cursorY = y + CHAT_PAD + headerHeight + 10;
  if (laidOut.length === 0) {
    ctx.textAlign = 'left';
    ctx.font = font(400, 13);
    ctx.fillStyle = alpha(colors.text, 0.4);
    ctx.fillText('Waiting for chat', x + CHAT_PAD, cursorY + 10);
  } else {
    ctx.textAlign = 'left';
    ctx.font = font(500, 14);
    for (const item of laidOut) {
      for (const line of item.lines) {
        let cursorX = x + CHAT_PAD;
        for (const run of line) {
          ctx.fillStyle = run.color;
          ctx.fillText(run.text, cursorX, cursorY + 10);
          cursorX += ctx.measureText(run.text).width;
        }
        cursorY += 20;
      }
      cursorY += 6;
    }
  }
  ctx.restore();
};

/** The subathon clock, in the top right as the studio preview places it. */
const drawSubathon = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  twitch: StageTwitch,
  remainingMs: number,
): void => {
  const width = 520;
  const height = 190;
  const x = WIDTH - 32 - width;
  const y = 32;

  fillPanel(ctx, colors, x, y, width, height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(600, 11);
  ctx.fillStyle = alpha(colors.text, 0.45);
  ctx.fillText('SUBATHON', x + width / 2, y + 32);

  ctx.font = font(700, 60);
  ctx.fillStyle = colors.text;
  ctx.fillText(
    remainingMs > 0 ? clock(remainingMs) : "Time's up",
    x + width / 2,
    y + 92,
  );

  ctx.font = font(400, 14);
  ctx.fillStyle = alpha(colors.text, 0.5);
  ctx.fillText(
    twitch.channel ? `twitch.tv/${twitch.channel}` : 'Stream clock',
    x + width / 2,
    y + 150,
  );
};

/** The newest event, while it is younger than an alert lives. */
const ALERT_MS = 6000;
const ALERT_EXIT_MS = 360;
const ALERT_ENTER_MS = 520;
const ALERT_WIDTH = 520;
const drawStar = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
): void => {
  ctx.beginPath();
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
};

/** The alert's icon, drawn in the same 24 px grid as the site icons. */
const drawAlertIcon = (
  ctx: CanvasRenderingContext2D,
  kind: string,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void => {
  ctx.save();
  ctx.translate(cx, cy);
  const scale = size / 24;
  ctx.scale(scale, scale);
  ctx.fillStyle = color;

  switch (kind) {
    case 'donation': {
      ctx.beginPath();
      ctx.moveTo(0, 9);
      ctx.bezierCurveTo(-15, -1, -12, -12, -5, -12);
      ctx.bezierCurveTo(-1, -12, 0, -9, 0, -6);
      ctx.bezierCurveTo(0, -9, 1, -12, 5, -12);
      ctx.bezierCurveTo(12, -12, 15, -1, 0, 9);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'sub':
      drawStar(ctx, 0, 0, 12, 5.2);
      break;
    case 'follow': {
      ctx.beginPath();
      ctx.arc(-3, -6, 5, 0, Math.PI * 2);
      ctx.fill();
      roundRect(ctx, -13, 1, 20, 11, 5.5);
      ctx.fill();
      roundRect(ctx, 7, -9, 4, 12, 2);
      ctx.fill();
      roundRect(ctx, 3, -5, 12, 4, 2);
      ctx.fill();
      break;
    }
    case 'cheer': {
      ctx.beginPath();
      ctx.moveTo(2, -13);
      ctx.lineTo(-8, 2);
      ctx.lineTo(-1, 2);
      ctx.lineTo(-3, 13);
      ctx.lineTo(8, -2);
      ctx.lineTo(1, -2);
      ctx.closePath();
      ctx.fill();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.bezierCurveTo(8, -12, 10, -5, 10, 2);
      ctx.quadraticCurveTo(10, 6, 12, 8);
      ctx.lineTo(-12, 8);
      ctx.quadraticCurveTo(-10, 6, -10, 2);
      ctx.bezierCurveTo(-10, -5, -8, -12, 0, -12);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 10.5, 3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  ctx.restore();
};

/**
 * The alert card on the broadcast canvas. It matches the DOM alert and the
 * other overlays: a flat panel with the same type, plus one flat morphing
 * shape for the alert icon.
 */
const drawAlert = (
  ctx: CanvasRenderingContext2D,
  colors: StageColors,
  event: StageTwitchEvent,
  elapsed: number,
  presence: number,
  time: number,
  reduce: boolean,
): void => {
  const shapeTime = time + event.id * 900;
  const width = ALERT_WIDTH;
  const x = (WIDTH - width) / 2;
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const detail = alertDetail(event);

  ctx.save();
  ctx.font = font(400, 18);
  const messageLines = event.message
    ? wrapText(ctx, event.message, width - 56)
    : [];
  const messageBlock =
    messageLines.length > 0 ? 16 + messageLines.length * 28 : 0;
  const height = 28 + 14 + 20 + 84 + 18 + 22 + 6 + 36 + messageBlock + 28;
  const y = (HEIGHT - height) / 2;

  const enter = clamp01(elapsed / ALERT_ENTER_MS);
  const pop = reduce ? 1 : easeOutBack(enter);
  const enterAlpha = reduce ? 1 : clamp01(elapsed / 260);
  const leave = clamp01((elapsed - ALERT_MS) / ALERT_EXIT_MS);
  const leaveEase = easeInOutCubic(leave);
  const presenceEase = easeInOutCubic(presence);
  const rootAlpha = Math.min(enterAlpha, 1 - leaveEase) * presenceEase;
  if (rootAlpha <= 0.001) {
    ctx.restore();
    return;
  }

  const scale = (0.92 + 0.08 * pop) * (1 - 0.04 * leaveEase);
  const offsetY = reduce
    ? 0
    : 28 * (1 - pop) - 18 * leaveEase + 14 * (1 - presenceEase);

  ctx.globalAlpha = rootAlpha;
  ctx.translate(cx, cy + offsetY);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);

  // Flat panel and bottom drain bar, like the goal panel's track.
  roundRect(ctx, x, y, width, height, 24);
  ctx.fillStyle = colors.panel;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const remaining = clamp01(1 - elapsed / ALERT_MS);
  ctx.fillStyle = colors.field;
  ctx.fillRect(x, y + height - 4, width, 4);
  ctx.fillStyle = colors.primary;
  ctx.fillRect(x, y + height - 4, width * remaining, 4);
  ctx.restore();

  const revealStep = (delay: number): { a: number; dy: number } => {
    if (reduce) return { a: 1, dy: 0 };
    const step = clamp01((elapsed - delay) / 420);
    return { a: easeOutCubic(step), dy: 10 * (1 - easeOutCubic(step)) };
  };

  const kickerTop = y + 28;
  const shapeTop = kickerTop + 14 + 20;
  const nameTop = shapeTop + 84 + 18;
  const detailTop = nameTop + 22 + 6;
  const messageTop = detailTop + 36 + 16;

  // Kicker, in the same style as the subathon and goal labels.
  const rK = revealStep(60);
  ctx.save();
  ctx.globalAlpha = rootAlpha * rK.a;
  ctx.font = font(600, 11);
  ctx.fillStyle = alpha(colors.text, 0.45);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    alertKicker(event).toUpperCase(),
    cx,
    kickerTop + 7 + rK.dy,
    width - 56,
  );
  ctx.restore();

  // Flat morphing icon shape, with its own small pop.
  const rM = revealStep(120);
  const medalT = reduce ? 1 : clamp01((elapsed - 120) / 420);
  const medalEase = reduce ? 1 : easeOutBack(medalT);
  const shapeCy = shapeTop + 42 + rM.dy;
  ctx.save();
  ctx.globalAlpha = rootAlpha * rM.a;
  ctx.translate(cx, shapeCy);
  const medalScale = reduce ? 1 : 0.5 + 0.5 * medalEase;
  ctx.scale(medalScale, medalScale);
  drawMorphShape(ctx, {
    cx: 0,
    cy: 0,
    size: 92,
    time: shapeTime,
    color: mixColor(colors.primary, colors.panel, 0.16),
    periodMs: 24000,
    offset: event.id % SHAPE_CYCLE.length,
    holdMs: 1200,
    morphMs: 900,
  });
  drawAlertIcon(ctx, event.kind, 0, 0, 28, colors.primary);
  ctx.restore();

  // Name.
  const rN = revealStep(190);
  ctx.save();
  ctx.globalAlpha = rootAlpha * rN.a;
  ctx.font = font(500, 18);
  ctx.fillStyle = alpha(colors.text, 0.7);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(event.name || 'Anonymous', cx, nameTop + 11 + rN.dy, width - 56);
  ctx.restore();

  // Detail.
  const rD = revealStep(250);
  ctx.save();
  ctx.globalAlpha = rootAlpha * rD.a;
  ctx.font = font(700, 30);
  ctx.fillStyle = colors.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(detail, cx, detailTop + 18 + rD.dy, width - 56);
  ctx.restore();

  // Message.
  if (messageLines.length > 0) {
    const rMsg = revealStep(310);
    ctx.save();
    ctx.globalAlpha = rootAlpha * rMsg.a;
    ctx.font = font(400, 18);
    ctx.fillStyle = alpha(colors.text, 0.7);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    messageLines.forEach((line, index) => {
      ctx.fillText(
        line,
        cx,
        messageTop + 14 + index * 28 + rMsg.dy,
        width - 56,
      );
    });
    ctx.restore();
  }

  ctx.restore();
};

/** Fade and move an overlay in or out around its own anchor. */
const withPresence = (
  ctx: CanvasRenderingContext2D,
  amount: number,
  anchor: { x: number; y: number },
  offset: { x?: number; y?: number; scale?: number },
  draw: () => void,
): void => {
  if (amount <= 0) return;
  const eased = easeInOutCubic(amount);
  const scale = 1 - (1 - eased) * (1 - (offset.scale ?? 1));
  ctx.save();
  ctx.globalAlpha *= eased;
  ctx.translate(anchor.x, anchor.y);
  ctx.scale(scale, scale);
  ctx.translate(-anchor.x, -anchor.y);
  ctx.translate((offset.x ?? 0) * (1 - eased), (offset.y ?? 0) * (1 - eased));
  draw();
  ctx.restore();
};

/**
 * Build the stage. The video element is the studio preview, which already
 * plays the current capture; drawing from it keeps one decode path.
 */
export const createStage = (options: {
  video: HTMLVideoElement;
  /** False while the camera is off or no capture is playing. */
  hasVideo: () => boolean;
  state: StageState;
}): Stage => {
  const { video, hasVideo } = options;
  const colors = readColors();
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The browser has no canvas for the stream');

  let state = options.state;
  let stateAt = Date.now();
  let stopped = false;
  let frame = 0;
  const started = performance.now();
  let last = started;
  let lastDraw = 0;
  const reduce =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const OVERLAY_IN_MS = 420;
  const OVERLAY_OUT_MS = 300;

  // The cover in the picture, and its fade: in over 0.65 s, out over 0.45 s,
  // the same timing the OBS scene source uses.
  let cover: 'starting' | 'brb' | null =
    options.state.scene === 'live' ? null : options.state.scene;
  let coverAlpha = cover ? 0 : 0;
  let coverLeaving = false;

  // How far each switchable overlay is into view; animated on every toggle.
  const presence = { alerts: 0, goal: 0, subathon: 0, chat: 0 };

  // One alert at a time, for the same six seconds as the DOM alert box.
  let alertSeen: number | null = null;
  const alertQueue: StageTwitchEvent[] = [];
  let currentAlert: StageTwitchEvent | null = null;
  let alertElapsed = 0;

  const queueNewAlerts = (twitch: StageTwitch | null): void => {
    if (!twitch) return;
    const newest = twitch.events.reduce(
      (max, event) => Math.max(max, event.id),
      0,
    );
    if (alertSeen === null) {
      alertSeen = newest;
      return;
    }
    if (newest <= alertSeen) return;
    const fresh = twitch.events
      .filter((event) => event.id > (alertSeen ?? 0))
      .sort((a, b) => a.id - b.id);
    alertSeen = newest;
    alertQueue.push(...fresh);
  };
  queueNewAlerts(options.state.twitch);

  const draw = (): void => {
    if (stopped) return;
    frame = requestAnimationFrame(draw);
    const timestamp = performance.now();
    // The stream runs at 30 fps. Skipping the extra display frames keeps the
    // same picture and animation timing for half the drawing work on the VM.
    if (timestamp - lastDraw < 1000 / FPS - 2) return;
    lastDraw = timestamp;
    const dt = Math.min(100, timestamp - last);
    last = timestamp;
    const now = timestamp - started;

    const wanted = state.scene === 'live' ? null : state.scene;
    if (wanted !== cover) {
      if (wanted) {
        cover = wanted;
        coverAlpha = 0;
        coverLeaving = false;
      } else if (cover) {
        coverLeaving = true;
      }
    }
    if (cover) {
      if (coverLeaving) {
        coverAlpha = Math.max(0, coverAlpha - dt / 450);
        if (coverAlpha <= 0) {
          cover = null;
          coverLeaving = false;
        }
      } else {
        coverAlpha = Math.min(1, coverAlpha + dt / 650);
      }
    }

    // Video first, fitted with black bars, like the preview's object-contain.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (
      hasVideo() &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      const scale = Math.min(
        WIDTH / video.videoWidth,
        HEIGHT / video.videoHeight,
      );
      const dw = video.videoWidth * scale;
      const dh = video.videoHeight * scale;
      ctx.drawImage(video, (WIDTH - dw) / 2, (HEIGHT - dh) / 2, dw, dh);
    }

    const twitch = state.twitch;
    const live = state.scene === 'live' && twitch !== null;
    const goalWanted = Boolean(
      live &&
      state.overlays.goal &&
      twitch?.goal.enabled &&
      twitch.goal.target > 0,
    );
    const subathonWanted = Boolean(
      live && state.overlays.subathon && twitch?.subathon.enabled,
    );
    const alertsWanted = Boolean(live && state.overlays.alerts);
    const chatWanted = Boolean(live && state.overlays.chat);
    const stepPresence = (value: number, wantedOn: boolean): number =>
      wantedOn
        ? Math.min(1, value + dt / OVERLAY_IN_MS)
        : Math.max(0, value - dt / OVERLAY_OUT_MS);
    presence.goal = stepPresence(presence.goal, goalWanted);
    presence.subathon = stepPresence(presence.subathon, subathonWanted);
    presence.alerts = stepPresence(presence.alerts, alertsWanted);
    presence.chat = stepPresence(presence.chat, chatWanted);

    if (twitch) {
      if (live) {
        if (!currentAlert && alertQueue.length > 0) {
          currentAlert = alertQueue.shift() ?? null;
          alertElapsed = 0;
        } else if (currentAlert) {
          alertElapsed += dt;
          if (alertElapsed >= ALERT_MS + ALERT_EXIT_MS) {
            currentAlert = alertQueue.shift() ?? null;
            alertElapsed = 0;
          }
        }
      }
      if (presence.goal > 0) {
        withPresence(
          ctx,
          presence.goal,
          { x: WIDTH / 2, y: HEIGHT - 40 - 98 },
          { y: 26, scale: 0.96 },
          () => drawGoal(ctx, colors, twitch),
        );
      }
      if (presence.subathon > 0) {
        const elapsed = Date.now() - stateAt;
        withPresence(
          ctx,
          presence.subathon,
          { x: WIDTH - 32 - 260, y: 32 + 95 },
          { x: 24, scale: 0.95 },
          () =>
            drawSubathon(
              ctx,
              colors,
              twitch,
              Math.max(0, twitch.subathon.remainingMs - elapsed),
            ),
        );
      }
      if (presence.chat > 0) {
        withPresence(
          ctx,
          presence.chat,
          { x: CHAT_X + CHAT_WIDTH / 2, y: CHAT_Y + 80 },
          { x: -24, scale: 0.96 },
          () => drawChat(ctx, colors, state.chat, twitch.channel),
        );
      }
      if (currentAlert && presence.alerts > 0) {
        drawAlert(
          ctx,
          colors,
          currentAlert,
          alertElapsed,
          presence.alerts,
          now,
          reduce,
        );
      }
    }

    if (cover) {
      ctx.save();
      ctx.globalAlpha = coverAlpha;
      drawCover(ctx, colors, twitch, cover, now);
      ctx.restore();
    }
    pushFrame(timestamp);
  };

  // Send frames through a MediaStreamTrackGenerator when the browser has one:
  // we make each frame ourselves, so at most one frame is in flight instead of
  // a growing capture queue. The canvas capture stream is the fallback.
  type VideoGenerator = MediaStreamTrack & {
    readonly writable: WritableStream<VideoFrame>;
  };
  type VideoGeneratorCtor = new (options: { kind: 'video' }) => VideoGenerator;
  const GeneratorCtor = (
    window as unknown as { MediaStreamTrackGenerator?: VideoGeneratorCtor }
  ).MediaStreamTrackGenerator;
  let writer: WritableStreamDefaultWriter<VideoFrame> | null = null;
  let generator: VideoGenerator | null = null;
  if (GeneratorCtor) {
    try {
      generator = new GeneratorCtor({ kind: 'video' });
      writer = generator.writable.getWriter();
      writer.closed.catch(() => undefined);
    } catch {
      generator = null;
      writer = null;
    }
  }
  const capture = generator ? null : canvas.captureStream(FPS);
  const track = generator ?? capture?.getVideoTracks()[0];
  if (!track) throw new Error('The browser has no video track for the stream');
  const stream = new MediaStream([track]);
  let pending = 0;
  const pushFrame = (timestamp: number): void => {
    if (!writer || pending > 0) return;
    try {
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(timestamp * 1000),
      });
      pending += 1;
      writer.write(frame).then(
        () => {
          pending -= 1;
          frame.close();
        },
        () => {
          pending -= 1;
          frame.close();
        },
      );
    } catch {
      // The next frame tries again.
    }
  };
  frame = requestAnimationFrame(draw);

  return {
    stream,
    setState: (next: StageState): void => {
      queueNewAlerts(next.twitch);
      state = next;
      stateAt = Date.now();
    },
    stop: (): void => {
      stopped = true;
      cancelAnimationFrame(frame);
      if (writer) void writer.close().catch(() => undefined);
      track.stop();
    },
  };
};
