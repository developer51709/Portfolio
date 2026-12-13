/**
 * Drawing helpers for the expressive cards: text metrics, blobby shapes,
 * icons, chips and the SVG wrapper with its animations.
 *
 * Ported from the Expressive Profile renderer (MIT), so the cards keep that
 * style: Google Sans Flex, Material Symbols and the Material 3 shapes.
 */
import metrics from './metrics.json';
import { FONT } from './font.ts';
import { BRANDS, SYMBOLS } from './icons.ts';
import type { Palette, ShapeName } from './types.ts';

const METRICS = metrics as Record<string, Record<string, number>>;

// Text
export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

export function textWidth(s: string, size: number, weight = 400): number {
  const key = [400, 500, 600, 700].reduce((a, b) =>
    Math.abs(b - weight) < Math.abs(a - weight) ? b : a,
  );
  const table = METRICS[String(key)] ?? {};
  let width = 0;
  for (const c of s) width += table[c] ?? 0.55;
  return width * size;
}

/** Break text into at most `lines` lines that fit `width`. */
export function wrap(
  s: string,
  size: number,
  width: number,
  weight = 400,
  lines = 2,
): string[] {
  const out: string[] = [];
  let current = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const trial = current ? `${current} ${word}` : word;
    if (textWidth(trial, size, weight) <= width || !current) current = trial;
    else {
      out.push(current);
      current = word;
    }
  }
  out.push(current);
  if (out.length > lines) {
    out.length = lines;
    let last = out[lines - 1] ?? '';
    while (textWidth(`${last}…`, size, weight) > width && last.includes(' ')) {
      last = last.slice(0, last.lastIndexOf(' '));
    }
    out[lines - 1] = `${last}…`;
  }
  return out;
}

/** Cut text to `width` and add an ellipsis when it does not fit. */
export function fit(
  s: string,
  size: number,
  width: number,
  weight = 400,
): string {
  if (textWidth(s, size, weight) <= width) return s;
  let text = s;
  while (text.length > 1 && textWidth(`${text}…`, size, weight) > width) {
    text = text.slice(0, -1);
  }
  return `${text.trimEnd()}…`;
}

export function mix(a: string, b: string, t: number): string {
  const channels = [1, 3, 5].map((i) => {
    const from = Number.parseInt(a.slice(i, i + 2), 16);
    const to = Number.parseInt(b.slice(i, i + 2), 16);
    return Math.round(from + (to - from) * t)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

// Shapes
const SHAPE_PARAMS: Record<ShapeName, [number, number, number, number?]> = {
  cookie: [9, 0.07, 1],
  cookie12: [12, 0.05, 1],
  clover: [4, 0.2, 1],
  sunny: [8, 0.1, 2.2, 0.12],
  flower: [8, 0.16, 1],
  pill: [2, 0, 1],
  soft: [4, 0.05, 0.6],
  gem: [6, 0.07, 1.6],
};

export const SHAPE_NAMES = Object.keys(SHAPE_PARAMS) as ShapeName[];
const STEPS = 180;

/**
 * A signed power curve, `sign(c) * |c| ** (1 / sharp)`.
 *
 * The plain form turns vertical at `c = 0`, which leaves a pinched notch where
 * the lobes meet. A small floor (`round`) on the base keeps the slope finite,
 * so the notch stays curved and the outline reads as smooth. Only shapes that
 * pass a `round` value change; the rest keep the sharp form.
 */
function wave(c: number, sharp: number, round = 0): number {
  if (sharp <= 1 || round === 0) {
    return Math.sign(c) * Math.abs(c) ** (1 / sharp);
  }
  const scaled = c * (Math.abs(c) + round) ** (1 / sharp - 1);
  return scaled / (1 + round) ** (1 / sharp - 1);
}

function radii(kind: ShapeName): number[] {
  const [n, a, sharp, round] = SHAPE_PARAMS[kind] ?? SHAPE_PARAMS.cookie;
  const out: number[] = [];
  for (let i = 0; i < STEPS; i += 1) {
    const t = (2 * Math.PI * i) / STEPS;
    out.push(1 - a + a * wave(Math.cos(n * t), sharp, round));
  }
  return out;
}

/** A closed path through every point, with a smooth curve on each edge. */
function smoothPath(points: readonly (readonly [number, number])[]): string {
  const n = points.length;
  const at = (i: number) => points[(i + n) % n]!;
  const [firstX, firstY] = at(0);
  const parts = [`M${firstX.toFixed(1)} ${firstY.toFixed(1)}`];

  for (let i = 0; i < n; i += 1) {
    const [x0, y0] = at(i - 1);
    const [x1, y1] = at(i);
    const [x2, y2] = at(i + 1);
    const [x3, y3] = at(i + 2);
    const c1x = x1 + (x2 - x0) / 6;
    const c1y = y1 + (y2 - y0) / 6;
    const c2x = x2 - (x3 - x1) / 6;
    const c2y = y2 - (y3 - y1) / 6;
    parts.push(
      `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    );
  }

  parts.push('Z');
  return parts.join(' ');
}

function radiiPath(rs: number[], cx: number, cy: number, r: number): string {
  const points = rs.map((k, i) => {
    const t = (2 * Math.PI * i) / rs.length - Math.PI / 2;
    return [cx + r * k * Math.cos(t), cy + r * k * Math.sin(t)] as const;
  });
  return smoothPath(points);
}

export function shape(
  kind: ShapeName,
  cx: number,
  cy: number,
  r: number,
): string {
  return radiiPath(radii(kind), cx, cy, r);
}

// Icons
export function icon(
  name: string,
  x: number,
  y: number,
  size: number,
  fill: string,
  /** Use the solid glyph when Material Symbols has one. */
  filled = false,
): string {
  if (name.startsWith('brand:')) {
    const brand = BRANDS[name.slice(6)];
    if (!brand) return '';
    return `<path d="${brand.d}" fill="${fill}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(size / 24).toFixed(4)})"/>`;
  }
  const d = (filled ? SYMBOLS[`${name}#fill`] : undefined) ?? SYMBOLS[name];
  if (!d) return '';
  const scale = size / 960;
  return `<path d="${d}" fill="${fill}" transform="translate(${x.toFixed(1)} ${(y + 960 * scale).toFixed(1)}) scale(${scale.toFixed(4)})"/>`;
}

/** The Simple Icons title and brand colour, when the icon is a brand. */
export function brandOf(name: string): { title: string; color: string } | null {
  if (!name.startsWith('brand:')) return null;
  const brand = BRANDS[name.slice(6)];
  return brand ? { title: brand.title, color: `#${brand.c}` } : null;
}

// Svg
export function txt(
  x: number,
  y: number,
  s: string,
  size: number,
  fill: string,
  o: {
    weight?: number;
    cls?: string;
    delay?: number;
    anchor?: string;
    extra?: string;
  } = {},
): string {
  let style = `font-size:${size}px;font-weight:${o.weight ?? 400};`;
  if (o.delay !== undefined) style += `animation-delay:${o.delay.toFixed(2)}s;`;
  const cls = o.cls ? ` class="${o.cls}"` : '';
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${fill}" text-anchor="${o.anchor ?? 'start'}" style="${style}"${cls}${o.extra ?? ''}>${esc(s)}</text>`;
}

export function pop(body: string, delay: number, cls = 'pop'): string {
  return `<g class="${cls}" style="animation-delay:${delay.toFixed(2)}s">${body}</g>`;
}

const CSS = `
.up{animation:up .8s cubic-bezier(.05,.7,.1,1) both}
.pop{transform-box:fill-box;transform-origin:center;animation:pop .6s cubic-bezier(.34,1.56,.64,1) both}
.fade{animation:fade .9s ease both}
.spin{transform-box:fill-box;transform-origin:center;animation:spin 40s linear infinite}
.spin-r{transform-box:fill-box;transform-origin:center;animation:spin 28s linear infinite reverse}
.bob{transform-box:fill-box;transform-origin:center;animation:bob 7s ease-in-out infinite}
.grow{transform-box:fill-box;transform-origin:left center;animation:grow 1.1s cubic-bezier(.2,0,0,1) both}
.wght{animation:wght 1.6s cubic-bezier(.2,0,0,1) .2s both}
.wave{animation:wave 2.4s linear infinite}
.blink{animation:blink 1s step-end infinite}
@keyframes blink{50%{opacity:0}}
@keyframes up{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:scale(1)}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes bob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-10px) rotate(12deg)}}
@keyframes grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes wght{from{font-variation-settings:'ROND' 100,'wght' 400}to{font-variation-settings:'ROND' 100,'wght' 760}}
@keyframes wave{from{transform:translateX(0)}to{transform:translateX(-48px)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

/**
 * Wrap a drawing in an SVG document.
 *
 * The font travels inside the file as a data URI: GitHub serves the card as an
 * image and will not load an external font, so this is what keeps the type
 * looking right in a README.
 */
export function svg(
  w: number,
  h: number,
  body: string,
  title: string,
  motion = true,
): string {
  const fonts = body.includes('<text')
    ? `@font-face{font-family:G;src:url(data:font/woff2;base64,${FONT}) format('woff2');font-weight:400 800}`
    : '';
  const css =
    fonts +
    `text{font-family:G,'Google Sans','Segoe UI',Roboto,sans-serif;font-variation-settings:'ROND' 100}` +
    CSS +
    (motion ? '' : '*{animation:none!important}');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${+w.toFixed(2)}" height="${+h.toFixed(2)}" viewBox="0 0 ${+w.toFixed(2)} ${+h.toFixed(2)}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title><style>${css}</style>${body}</svg>`
  );
}

/** A Material 3 pill with an icon and a label. Returns the markup and width. */
export function chip(
  p: Palette,
  x: number,
  y: number,
  label: string,
  o: {
    icon?: string;
    delay?: number;
    h?: number;
    size?: number;
    style?: 'tonal' | 'outlined';
    filled?: boolean;
  } = {},
): [string, number] {
  const h = o.h ?? 36;
  const size = o.size ?? 15;
  const pad = 14;
  const iconWidth = o.icon ? 18 : 0;
  const gap = o.icon ? 8 : 0;
  const w = pad * 2 + iconWidth + gap + textWidth(label, size, 500);
  let bg: string;
  let fg: string;
  if (o.style === 'tonal') {
    bg = `<rect x="${x}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="10" fill="${p.secondaryContainer}"/>`;
    fg = p.onSecondaryContainer ?? '';
  } else {
    bg = `<rect x="${x + 0.5}" y="${y + 0.5}" width="${(w - 1).toFixed(1)}" height="${h - 1}" rx="10" fill="${p.surfaceContainerLow}" stroke="${p.outlineVariant}"/>`;
    fg = p.onSurfaceVariant ?? '';
  }
  let body = bg;
  if (o.icon)
    body += icon(
      o.icon,
      x + pad,
      y + (h - 18) / 2,
      18,
      p.primary ?? '',
      o.filled,
    );
  body += txt(
    x + pad + iconWidth + gap,
    y + h / 2 + size * 0.36,
    label,
    size,
    fg,
    {
      weight: 500,
    },
  );
  return [pop(body, o.delay ?? 0), w];
}
