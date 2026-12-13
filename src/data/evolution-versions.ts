/**
 * The design history shown at /evolve.
 *
 * Each entry points at a real build of this site, taken from the commit named
 * in `commit`. Nothing here is redrawn: the page loads the archived build in a
 * frame, so the design you see is the design that shipped.
 *
 * To add a version (for example the upcoming theme redesign):
 *   1. Pick the commit that lands the new theme.
 *   2. Build that commit in a worktree: npm ci && npm run build.
 *   3. Copy its dist into `public/evolution/<id>/` and rewrite `="/assets/`
 *      to `="./assets/"` in that index.html.
 *   4. Add one entry below. The page needs no other change.
 */

export interface EvolutionVersion {
  /** Folder name under `public/evolution/`. */
  id: string;
  date: string;
  label: string;
  /** The commit the build came from, or the branch for the live site. */
  commit: string;
  /** What changed in this version, one line. */
  note: string;
  /** Path under the site base, without a leading slash. Empty = live site. */
  path: string;
}

export const EVOLUTION_VERSIONS: EvolutionVersion[] = [
  {
    id: '2026-01',
    date: '6 Jan 2026',
    label: 'GitProfile',
    commit: '8b010ec · Create index.html, style.css, script.js',
    note: 'The first build: a plain profile card, one stylesheet and one script.',
    path: 'evolution/2026-01/index.html',
  },
  {
    id: '2026-02',
    date: '25 Feb 2026',
    label: 'VOTOX landing',
    commit: '490f575 · Add a landing page for the VOTOX security bot',
    note: 'The first dark theme, built for the VOTOX bot page.',
    path: 'evolution/2026-02/index.html',
  },
  {
    id: '2026-06',
    date: '12 Jun 2026',
    label: 'Immersive redesign',
    commit: '548814a · Redesign website with immersive animated visuals',
    note: 'Animated backgrounds, glass panels and a new hero.',
    path: 'evolution/2026-06/index.html',
  },
  {
    id: '2026-07',
    date: '18 Jul 2026',
    label: 'GitProfile rebuild',
    commit: 'd313c90 · Redesigned the website',
    note: 'The site moved to React, Vite and Tailwind.',
    path: 'evolution/2026-07/index.html',
  },
  {
    id: '2026-09a',
    date: '4 Sep 2026',
    label: 'Theme redesign',
    commit: 'a1bd1c4 · Redesigned the website theme',
    note: 'New colour seed and tonal surfaces across the site.',
    path: 'evolution/2026-09a/index.html',
  },
  {
    id: '2026-09b',
    date: '9 Sep 2026',
    label: 'Card redesign',
    commit: '6ef236e · Redesigned the cards',
    note: 'Every card moved to one rounded shell, icon tile and chip row.',
    path: 'evolution/2026-09b/index.html',
  },
  {
    id: '2026-12',
    date: '8 Dec 2026',
    label: 'Niko project card',
    commit: '76e95dd · Redesign the projects page around a live Niko card',
    note: 'The projects page started showing a live card.',
    path: 'evolution/2026-12/index.html',
  },
  {
    id: 'current',
    date: 'Today',
    label: 'Current site',
    commit: 'main · the site you are on',
    note: 'The live build, with the expressive Material console behind it.',
    path: '',
  },
];
