/**
 * The intro video renderer: a vertical 1080 x 1920 canvas with the same
 * animated background as the stream covers (starting soon and break screens)
 * and animated text slides for TikTok and YouTube Shorts.
 *
 * The background copies the DOM `SiteBackground`: two Material 3 shapes that
 * turn and morph through the shape set in the site palette. Everything is
 * drawn from a time value, so the preview and the recording show the same
 * frame at the same moment.
 */
import { radiiPath, shapeRadii, SHAPE_CYCLE, type ShapeName } from './shapes';

export const INTRO_WIDTH = 1080;
export const INTRO_HEIGHT = 1920;
export const INTRO_FPS = 30;
/** How long one slide takes to enter or leave. */
export const INTRO_TRANSITION_MS = 560;
export const INTRO_MIN_SLIDE_SECONDS = 1.2;
export const INTRO_MAX_SLIDE_SECONDS = 10;
export const INTRO_MAX_SLIDES = 8;

export const INTRO_TRANSITIONS = [
  { id: 'rise', label: 'Rise' },
  { id: 'slide', label: 'Slide' },
  { id: 'pop', label: 'Pop' },
] as const;
export type IntroTransition = (typeof INTRO_TRANSITIONS)[number]['id'];

export interface IntroSlide {
  id: string;
  /** The large line, split on new lines or wrapped to fit. */
  title: string;
  /** A smaller line under the title. Empty hides it. */
  note: string;
  /** How long the slide stays on screen, in seconds. */
  seconds: number;
}

export interface IntroConfig {
  slides: IntroSlide[];
  transition: IntroTransition;
  footer: string;
}

export interface IntroColors {
  bg: string;
  text: string;
  blobA: string;
  blobB: string;
}

export const clampSlideSeconds = (value: number): number => {
  const clamped = Math.max(
    INTRO_MIN_SLIDE_SECONDS,
    Math.min(INTRO_MAX_SLIDE_SECONDS, value),
  );
  return Math.round(clamped * 10) / 10;
};

export const newIntroSlide = (title = 'New text'): IntroSlide => ({
  id: `slide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
  title,
  note: '',
  seconds: 2.6,
});

export const defaultIntroConfig = (): IntroConfig => ({
  slides: [
    {
      id: 'intro-1',
      title: "Hey, I'm Nyxen",
      note: 'Welcome to the channel',
      seconds: 2.4,
    },
    {
      id: 'intro-2',
      title: 'Code, games and queer history',
      note: 'A little bit of everything',
      seconds: 2.8,
    },
    { id: 'intro-3', title: 'Follow for more', note: '', seconds: 2.4 },
  ],
  transition: 'rise',
  footer: 'nyxen.dev',
});

/** Accept whatever a browser stored, and keep only values the renderer can draw. */
export const normalizeIntroConfig = (value: unknown): IntroConfig => {
  const fallback = defaultIntroConfig();
  if (!value || typeof value !== 'object') return fallback;
  const raw = value as {
    slides?: unknown;
    transition?: unknown;
    footer?: unknown;
  };

  const slides: IntroSlide[] = Array.isArray(raw.slides)
    ? raw.slides
        .slice(0, INTRO_MAX_SLIDES)
        .flatMap((entry, index): IntroSlide[] => {
          if (!entry || typeof entry !== 'object') return [];
          const slide = entry as Record<string, unknown>;
          const title =
            typeof slide.title === 'string' ? slide.title.slice(0, 80) : '';
          const note =
            typeof slide.note === 'string' ? slide.note.slice(0, 120) : '';
          if (!title.trim() && !note.trim()) return [];
          const seconds =
            typeof slide.seconds === 'number' && Number.isFinite(slide.seconds)
              ? clampSlideSeconds(slide.seconds)
              : 2.6;
          const id =
            typeof slide.id === 'string' && slide.id
              ? slide.id
              : `slide-${index}`;
          return [{ id, title, note, seconds }];
        })
    : [];

  const transition = INTRO_TRANSITIONS.some(
    (item) => item.id === raw.transition,
  )
    ? (raw.transition as IntroTransition)
    : fallback.transition;
  const footer =
    typeof raw.footer === 'string' ? raw.footer.slice(0, 48) : fallback.footer;

  return {
    slides: slides.length ? slides : fallback.slides,
    transition,
    footer,
  };
};

export const introTotalMs = (config: IntroConfig): number =>
  config.slides.reduce(
    (total, slide) => total + clampSlideSeconds(slide.seconds) * 1000,
    0,
  );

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

const alpha = (color: string, value: number): string => {
  const rgb = parseColor(color);
  if (!rgb) return color;
  const opacity = Math.max(0, Math.min(1, value)).toFixed(3);
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${opacity})`;
};

const DEFAULT_COLORS: IntroColors = {
  bg: '#101014',
  text: '#e7e7ec',
  blobA: 'rgb(36, 46, 86)',
  blobB: 'rgb(47, 35, 55)',
};

/** Read the palette the site's appearance settings write onto the document. */
export const readIntroColors = (): IntroColors => {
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
    text: token('--color-base-content', DEFAULT_COLORS.text),
    blobA: mixColor(primaryContainer, bg, 0.72),
    blobB: mixColor(tertiaryContainer, bg, 0.72),
  };
};

const FONT = '"Google Sans Flex", "Segoe UI", system-ui, sans-serif';
const font = (weight: number, size: number): string =>
  `${weight} ${size}px ${FONT}`;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const easeInOutCubic = (value: number): number => {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
};
const easeOutBack = (value: number): number => {
  const t = clamp01(value);
  const c1 = 1.35;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

/** The same timings as the DOM background: hold, then morph to the next shape. */
const HOLD_MS = 3600;
const MORPH_MS = 1400;

/** One morphing Material shape, drawn the way `SiteBackground` animates it. */
const drawMorphShape = (
  ctx: CanvasRenderingContext2D,
  options: {
    shapes: ShapeName[];
    cx: number;
    cy: number;
    size: number;
    time: number;
    color: string;
    periodMs: number;
    reverse: boolean;
    delay: number;
  },
): void => {
  const { shapes, cx, cy, size, time, color, periodMs, reverse, delay } =
    options;
  const cycle = shapes.length;
  const span = HOLD_MS + MORPH_MS;
  const shifted = time + delay;
  const rawIndex = Math.floor(shifted / span);
  const index = ((rawIndex % cycle) + cycle) % cycle;
  const within = ((shifted % span) + span) % span;
  const progress =
    within < HOLD_MS ? 0 : Math.min(1, (within - HOLD_MS) / MORPH_MS);
  const from = shapeRadii(shapes[index]);
  const to = shapeRadii(shapes[(index + 1) % cycle]);
  const eased = 1 - (1 - progress) ** 3;
  const radii = from.map((value, i) => value + (to[i] - value) * eased);
  const path = new Path2D(radiiPath(radii));
  const angle =
    (((reverse ? -1 : 1) * 2 * Math.PI * time) / periodMs) % (Math.PI * 2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(size / 1000, size / 1000);
  ctx.translate(-500, -500);
  ctx.fillStyle = color;
  ctx.fill(path);
  ctx.restore();
};

/**
 * The stream cover background, sized for a vertical frame. One shape peeks in
 * from the top right and one from the bottom left, at the same sizes, speeds
 * and offsets as the CSS blobs on the starting soon and break screens.
 */
export const drawIntroBackground = (
  ctx: CanvasRenderingContext2D,
  colors: IntroColors,
  timeMs: number,
): void => {
  ctx.save();
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, INTRO_WIDTH, INTRO_HEIGHT);
  drawMorphShape(ctx, {
    shapes: SHAPE_CYCLE,
    cx: INTRO_WIDTH - 140,
    cy: 90,
    size: 620,
    time: timeMs,
    color: colors.blobA,
    periodMs: 70000,
    reverse: false,
    delay: 0,
  });
  drawMorphShape(ctx, {
    shapes: [...SHAPE_CYCLE].reverse(),
    cx: 50,
    cy: INTRO_HEIGHT - 30,
    size: 420,
    time: timeMs,
    color: colors.blobB,
    periodMs: 54000,
    reverse: true,
    delay: 2400,
  });
  ctx.restore();
};

/** Split text into lines no wider than `maxWidth` at the current font. */
const wrapText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] => {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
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
  return lines;
};

/** The largest title size that fits the width in up to `maxLines` lines. */
const fitTitle = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): { size: number; lines: string[]; tracking: number } => {
  for (let size = 156; size >= 70; size -= 6) {
    const tracking = Math.round(size * -0.025);
    ctx.font = font(700, size);
    ctx.letterSpacing = `${tracking}px`;
    const lines = wrapText(ctx, text, maxWidth);
    if (
      lines.length <= maxLines &&
      lines.every((line) => ctx.measureText(line).width <= maxWidth)
    ) {
      return { size, lines, tracking };
    }
  }
  const size = 70;
  const tracking = Math.round(size * -0.025);
  ctx.font = font(700, size);
  ctx.letterSpacing = `${tracking}px`;
  return { size, lines: wrapText(ctx, text, maxWidth), tracking };
};

interface TextMotion {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  blur: number;
}

const REST: TextMotion = { x: 0, y: 0, scale: 1, opacity: 1, blur: 0 };

/** Where a slide is during its entrance or exit, for the chosen transition. */
const motionFor = (
  transition: IntroTransition,
  phase: 'enter' | 'exit',
  progress: number,
): TextMotion => {
  const p = clamp01(progress);
  const e = easeInOutCubic(p);

  if (transition === 'rise') {
    return phase === 'enter'
      ? { x: 0, y: (1 - e) * 140, scale: 1, opacity: e, blur: (1 - e) * 12 }
      : { x: 0, y: -e * 120, scale: 1, opacity: 1 - e, blur: e * 10 };
  }
  if (transition === 'slide') {
    return phase === 'enter'
      ? {
          x: (1 - e) * 240,
          y: 0,
          scale: 1,
          opacity: Math.min(1, e * 1.35),
          blur: (1 - e) * 6,
        }
      : { x: -e * 240, y: 0, scale: 1, opacity: 1 - e, blur: e * 6 };
  }
  // pop
  return phase === 'enter'
    ? {
        x: 0,
        y: 0,
        scale: 0.84 + 0.16 * easeOutBack(p),
        opacity: Math.min(1, e * 1.6),
        blur: (1 - e) * 12,
      }
    : { x: 0, y: 0, scale: 1 + e * 0.08, opacity: 1 - e, blur: e * 8 };
};

/** One slide's title and note, centred in the frame with a motion applied. */
const drawSlide = (
  ctx: CanvasRenderingContext2D,
  slide: IntroSlide,
  colors: IntroColors,
  motion: TextMotion,
): void => {
  const title = slide.title.trim();
  const note = slide.note.trim();
  if (!title && !note) return;

  const maxTextWidth = 860;
  const noteSize = 46;
  const noteLineHeight = 66;
  const noteGap = 52;

  ctx.save();
  ctx.translate(
    INTRO_WIDTH / 2 + motion.x,
    Math.round(INTRO_HEIGHT * 0.45) + motion.y,
  );
  ctx.scale(motion.scale, motion.scale);
  ctx.globalAlpha = clamp01(motion.opacity);
  if (motion.blur > 0.05) ctx.filter = `blur(${motion.blur.toFixed(1)}px)`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let titleSize = 0;
  let titleLines: string[] = [];
  let titleTracking = 0;
  if (title) {
    const fitted = fitTitle(ctx, title, maxTextWidth, 3);
    titleSize = fitted.size;
    titleLines = fitted.lines;
    titleTracking = fitted.tracking;
  }

  let noteLines: string[] = [];
  if (note) {
    ctx.font = font(500, noteSize);
    ctx.letterSpacing = '0px';
    noteLines = wrapText(ctx, note, 880).slice(0, 3);
  }

  const titleLineHeight = titleSize * 1.08;
  const titleBlock = titleLines.length * titleLineHeight;
  const noteBlock =
    noteLines.length > 0 ? noteGap + noteLines.length * noteLineHeight : 0;
  let y = -(titleBlock + noteBlock) / 2;

  if (titleLines.length) {
    ctx.font = font(700, titleSize);
    ctx.letterSpacing = `${titleTracking}px`;
    ctx.fillStyle = colors.text;
    for (const line of titleLines) {
      ctx.fillText(line, 0, y + titleLineHeight / 2);
      y += titleLineHeight;
    }
  }

  if (noteLines.length) {
    y += noteGap;
    ctx.font = font(500, noteSize);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = alpha(colors.text, 0.66);
    for (const line of noteLines) {
      ctx.fillText(line, 0, y + noteLineHeight / 2);
      y += noteLineHeight;
    }
  }

  ctx.restore();
};

const drawFooter = (
  ctx: CanvasRenderingContext2D,
  colors: IntroColors,
  footer: string,
): void => {
  const text = footer.trim();
  if (!text) return;
  ctx.save();
  ctx.font = font(600, 36);
  ctx.letterSpacing = '1px';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = alpha(colors.text, 0.42);
  ctx.fillText(text, INTRO_WIDTH / 2, INTRO_HEIGHT - 280);
  ctx.restore();
};

/** Draw one frame of the intro at `timeMs` from the start of the video. */
export const drawIntroFrame = (
  ctx: CanvasRenderingContext2D,
  config: IntroConfig,
  colors: IntroColors,
  timeMs: number,
): void => {
  const total = introTotalMs(config);
  const t = Math.max(0, Math.min(Math.max(0, total - 1), timeMs));
  drawIntroBackground(ctx, colors, timeMs);

  const slides = config.slides;
  if (!slides.length) return;

  let start = 0;
  let index = slides.length - 1;
  for (let i = 0; i < slides.length; i += 1) {
    const span = clampSlideSeconds(slides[i].seconds) * 1000;
    if (t < start + span) {
      index = i;
      break;
    }
    start += span;
  }

  const elapsed = t - start;
  if (elapsed < INTRO_TRANSITION_MS) {
    const progress = elapsed / INTRO_TRANSITION_MS;
    // The old slide leaves first and the new one arrives after it, so the two
    // lines of text do not sit on top of each other at full opacity.
    if (index > 0) {
      const exit = Math.min(1, progress / 0.45);
      if (exit < 1) {
        drawSlide(
          ctx,
          slides[index - 1],
          colors,
          motionFor(config.transition, 'exit', exit),
        );
      }
    }
    const enter = Math.max(0, (progress - 0.3) / 0.7);
    drawSlide(
      ctx,
      slides[index],
      colors,
      motionFor(config.transition, 'enter', enter),
    );
  } else {
    drawSlide(ctx, slides[index], colors, REST);
  }

  drawFooter(ctx, colors, config.footer);
};

const RECORDING_FORMATS: Array<[string, 'mp4' | 'webm']> = [
  ['video/mp4;codecs=avc1.42E01E', 'mp4'],
  ['video/mp4;codecs=avc1.4D401F', 'mp4'],
  ['video/mp4', 'mp4'],
  ['video/webm;codecs=vp9', 'webm'],
  ['video/webm;codecs=vp8', 'webm'],
  ['video/webm', 'webm'],
];

/** The first container the browser can record; MP4 is preferred for TikTok. */
export const pickRecordingFormat = (): {
  mime: string;
  extension: 'mp4' | 'webm';
} => {
  if (typeof MediaRecorder === 'undefined') {
    return { mime: 'video/webm', extension: 'webm' };
  }
  for (const [mime, extension] of RECORDING_FORMATS) {
    if (MediaRecorder.isTypeSupported(mime)) return { mime, extension };
  }
  return { mime: '', extension: 'webm' };
};

export interface IntroRecording {
  blob: Blob;
  mime: string;
  extension: 'mp4' | 'webm';
}

/**
 * Record the intro from the preview canvas in real time. The tab must stay
 * open while it runs; the result is an MP4 when the browser can record it,
 * otherwise a WebM.
 */
export const recordIntroVideo = async (
  canvas: HTMLCanvasElement,
  config: IntroConfig,
  colors: IntroColors,
  onProgress?: (value: number) => void,
): Promise<IntroRecording> => {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error(
      'This browser cannot record video. Use a recent Chrome, Edge, Firefox or Safari.',
    );
  }
  if (typeof canvas.captureStream !== 'function') {
    throw new Error(
      'This browser cannot capture the preview canvas. Use a recent Chrome, Edge, Firefox or Safari.',
    );
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The preview canvas is not available.');

  const format = pickRecordingFormat();
  const stream = canvas.captureStream(INTRO_FPS);
  const options: MediaRecorderOptions = { videoBitsPerSecond: 8_000_000 };
  if (format.mime) options.mimeType = format.mime;

  try {
    const recorder = new MediaRecorder(stream, options);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () =>
        resolve(new Blob(chunks, { type: format.mime || 'video/webm' }));
      recorder.onerror = () =>
        reject(new Error('The browser stopped recording unexpectedly.'));
    });

    const totalMs = introTotalMs(config);
    // A short hold at the end, so the last frame reaches the file.
    const holdMs = 180;
    drawIntroFrame(ctx, config, colors, 0);
    recorder.start(200);
    const startedAt = performance.now();
    await new Promise<void>((resolve) => {
      const tick = (now: number) => {
        const elapsed = now - startedAt;
        drawIntroFrame(ctx, config, colors, Math.min(totalMs, elapsed));
        onProgress?.(Math.min(1, elapsed / totalMs));
        if (elapsed >= totalMs + holdMs) {
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    recorder.stop();
    const blob = await finished;
    onProgress?.(1);
    return {
      blob,
      mime: format.mime || 'video/webm',
      extension: format.extension,
    };
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
};
