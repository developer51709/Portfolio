import { useEffect, useRef, useState } from 'react';
import {
  radiiPath,
  shapeRadii,
  SHAPE_CYCLE,
  type ShapeName,
} from '../../utils/shapes';

/**
 * The site background, built the same way as the Expressive Profile editor.
 *
 * Two large Material 3 shapes sit behind the page, one top right and one bottom
 * left. Each one slowly morphs through the shape set and turns, so the surface
 * feels alive without a canvas or a shader. The shapes are flat colour from the
 * appearance palette; nothing is blurred.
 */

/** How long a shape rests, and how long the change to the next one takes. */
const HOLD_MS = 3600;
const MORPH_MS = 1400;

export const MorphShape = ({
  shapes,
  className,
  delay = 0,
  holdMs = HOLD_MS,
  morphMs = MORPH_MS,
  start = 0,
}: {
  shapes: ShapeName[];
  className: string;
  delay?: number;
  /** How long the shape rests before it changes. */
  holdMs?: number;
  /** How long the change to the next shape takes. */
  morphMs?: number;
  /** Which shape in the list to start from. */
  start?: number;
}) => {
  const firstIndex = start % shapes.length;
  const [path, setPath] = useState(() =>
    radiiPath(shapeRadii(shapes[firstIndex])),
  );
  const radii = useRef(shapeRadii(shapes[firstIndex]));

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let frame = 0;
    let index = start % shapes.length;
    let phase: 'hold' | 'morph' = 'hold';
    let phaseStart = performance.now() + delay;

    const tick = (now: number) => {
      const elapsed = now - phaseStart;

      if (phase === 'hold' && elapsed >= holdMs) {
        index = (index + 1) % shapes.length;
        phase = 'morph';
        phaseStart = now;
      } else if (phase === 'morph') {
        const t = Math.min(1, elapsed / morphMs);
        const eased = 1 - (1 - t) ** 3;
        const next = shapeRadii(shapes[index]);
        radii.current = radii.current.map(
          (value, i) => value + (next[i] - value) * eased,
        );
        setPath(radiiPath(radii.current));
        if (t >= 1) {
          phase = 'hold';
          phaseStart = now;
        }
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [shapes, delay, holdMs, morphMs, start]);

  return (
    <svg
      className={className}
      viewBox="0 0 1000 1000"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
};

/**
 * `absolute` pins the shapes to a sized parent instead of the window. The
 * studio preview is a fixed 1920 x 1080 stage, so the shapes must follow it.
 */
const SiteBackground = ({ absolute = false }: { absolute?: boolean }) => (
  <div
    className={absolute ? 'site-bg site-bg-absolute' : 'site-bg'}
    aria-hidden="true"
  >
    <MorphShape shapes={SHAPE_CYCLE} className="site-bg-blob site-bg-blob-a" />
    <MorphShape
      shapes={[...SHAPE_CYCLE].reverse()}
      className="site-bg-blob site-bg-blob-b"
      delay={2400}
    />
  </div>
);

export default SiteBackground;
