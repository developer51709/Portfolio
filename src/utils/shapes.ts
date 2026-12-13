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

const SHAPE_PARAMS: Record<ShapeName, [number, number, number]> = {
  cookie: [9, 0.07, 1],
  cookie12: [12, 0.05, 1],
  clover: [4, 0.2, 1],
  sunny: [8, 0.1, 2.2],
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

/** One radius per angle, from 1 (round) down to `1 - a`. */
export function shapeRadii(kind: ShapeName): number[] {
  const [n, a, sharp] = SHAPE_PARAMS[kind] ?? SHAPE_PARAMS.cookie;
  const out: number[] = [];
  for (let i = 0; i < SHAPE_STEPS; i += 1) {
    const t = (2 * Math.PI * i) / SHAPE_STEPS;
    const c = Math.cos(n * t);
    const wave = Math.sign(c) * Math.abs(c) ** (1 / sharp);
    out.push(1 - a + a * wave);
  }
  return out;
}

/** An SVG path for a set of radii, centred in a square box. */
export function radiiPath(radii: number[], size = 1000, inset = 20): string {
  const c = size / 2;
  const r = c - inset;
  const points = radii.map((k, i) => {
    const t = (2 * Math.PI * i) / radii.length - Math.PI / 2;
    return `${(c + r * k * Math.cos(t)).toFixed(1)} ${(c + r * k * Math.sin(t)).toFixed(1)}`;
  });
  return `M${points.join(' L')} Z`;
}
