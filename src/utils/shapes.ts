/**
 * Material 3 expressive shapes.
 *
 * The same curve maths the README cards use (server/cards/expressive/kit.ts),
 * copied here so the site background can draw and morph the same shapes in the
 * browser.
 */

export type ShapeName =
  | 'cookie'
  | 'cookie12'
  | 'clover'
  | 'sunny'
  | 'flower'
  | 'pill'
  | 'soft'
  | 'gem';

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

export const SHAPE_CYCLE: ShapeName[] = [
  'cookie',
  'clover',
  'sunny',
  'flower',
  'gem',
  'soft',
  'cookie12',
];

/** The number of points in every shape, so two shapes can morph point to point. */
export const SHAPE_STEPS = 160;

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

/** One radius per angle, from 1 (round) down to `1 - a`. */
export function shapeRadii(kind: ShapeName): number[] {
  const [n, a, sharp, round] = SHAPE_PARAMS[kind] ?? SHAPE_PARAMS.cookie;
  const out: number[] = [];
  for (let i = 0; i < SHAPE_STEPS; i += 1) {
    const t = (2 * Math.PI * i) / SHAPE_STEPS;
    out.push(1 - a + a * wave(Math.cos(n * t), sharp, round));
  }
  return out;
}

/**
 * An SVG path for a set of radii, centred in a square box.
 *
 * The points are joined with smooth cubic curves (Catmull-Rom, closed) instead
 * of straight lines, so the outline has no flat facets where it turns.
 */
export function radiiPath(radii: number[], size = 1000, inset = 20): string {
  const c = size / 2;
  const r = c - inset;
  const points = radii.map((k, i) => {
    const t = (2 * Math.PI * i) / radii.length - Math.PI / 2;
    return [c + r * k * Math.cos(t), c + r * k * Math.sin(t)] as const;
  });
  return closedSmoothPath(points);
}

/** A closed path through every point, with a curve on each edge. */
function closedSmoothPath(
  points: readonly (readonly [number, number])[],
): string {
  const n = points.length;
  const at = (i: number) => points[(i + n) % n];
  const [firstX, firstY] = points[0];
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
