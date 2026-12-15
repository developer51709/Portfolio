import type { Transition, Variants } from 'motion/react';

/**
 * The shared motion kit.
 *
 * Every animation on the site uses these values, so a page, a card and a sheet
 * all move at the same rate. Only `transform` and `opacity` animate, so the
 * browser can keep the work on the compositor.
 */

/** The default spring: quick to settle, no visible bounce on small moves. */
export const spring: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
  mass: 0.9,
};

/** A slower spring for large surfaces such as the nav pill and sheets. */
export const softSpring: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 30,
  mass: 1,
};

/** A tight spring for presses and small toggles. */
export const snapSpring: Transition = {
  type: 'spring',
  stiffness: 620,
  damping: 32,
  mass: 0.7,
};

/** Fade and rise. The one entrance for page content and cards. */
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: {
    opacity: 1,
    y: 0,
    transition: spring,
  },
};

/** A short fade, for content that already sits in place. */
export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.28 } },
};

/** Children of a list rise in order. Pass to the parent's `transition`. */
export const stagger = (step = 0.045, delay = 0.02): Transition => ({
  staggerChildren: step,
  delayChildren: delay,
});

/**
 * The site's soft curve, for fades that enter or leave without a bounce. The
 * stream's scene covers use it, so the switch to live looks eased, not cut.
 */
export const sceneEase: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** The standard press: a small, quick shrink. */
export const press = { scale: 0.97 };

/** The standard hover lift for a card or a button. */
export const lift = { y: -2 };
