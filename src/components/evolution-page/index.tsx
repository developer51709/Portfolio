import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  FaChevronLeft,
  FaChevronRight,
  FaExternalLinkAlt,
  FaTimes,
} from 'react-icons/fa';
import { EVOLUTION_VERSIONS } from '../../data/evolution-versions';
import { routeHref } from '../../hooks/usePathRoute';

const BASE = import.meta.env.BASE_URL || '/';

/**
 * A hidden page that shows the live site as it looked at each design commit.
 * The builds are archived under `public/evolution/`, so every frame is the real
 * page and scrolls on its own. The bar at the bottom moves between versions.
 */
const EvolutionPage = () => {
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  const version = EVOLUTION_VERSIONS[index];
  const src = useMemo(() => {
    const base = BASE.endsWith('/') ? BASE : `${BASE}/`;
    // Load the folder, not index.html: the old routers read the pathname, and
    // a trailing "index.html" made some of them show their 404 page.
    return version.path ? `${base}${version.path}` : base;
  }, [version]);

  const go = useCallback((next: number) => {
    const wrapped =
      (next + EVOLUTION_VERSIONS.length) % EVOLUTION_VERSIONS.length;
    setLoaded(false);
    setIndex(wrapped);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') go(index + 1);
      if (event.key === 'ArrowLeft') go(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, index]);

  // Keep the active chip visible in the horizontal rail.
  useEffect(() => {
    const rail = railRef.current;
    const chip = rail?.querySelector<HTMLElement>(`[data-chip="${index}"]`);
    if (!rail || !chip) return;
    rail.scrollTo({
      left: chip.offsetLeft - rail.clientWidth / 2 + chip.clientWidth / 2,
      behavior: reduce ? 'auto' : 'smooth',
    });
  }, [index, reduce]);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-base-200">
      <iframe
        key={version.id}
        src={src}
        title={`${version.label} — ${version.date}`}
        className={`min-h-0 w-full flex-1 border-0 bg-white transition-opacity duration-300 ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
        onLoad={() => setLoaded(true)}
      />

      {!loaded && (
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-[7.5rem] grid place-items-center">
          <motion.span
            animate={{ opacity: [0.4, 1, 0.4] }}
            transition={{ duration: 1.2, repeat: Infinity }}
            className="rounded-full bg-base-content/10 px-4 py-2 text-xs text-base-content/70"
          >
            Loading {version.date}…
          </motion.span>
        </div>
      )}

      {/* Exit controls, floating over the frame. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-end gap-1.5 p-3">
        <div className="pointer-events-auto flex items-center gap-1.5">
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            aria-label="Open this version in a new tab"
            className="grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white/70 backdrop-blur transition-colors hover:text-white"
          >
            <FaExternalLinkAlt className="h-3 w-3" />
          </a>
          <a
            href={routeHref('')}
            aria-label="Back to the site"
            className="grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white/70 backdrop-blur transition-colors hover:text-white"
          >
            <FaTimes className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* The version bar. */}
      <motion.div
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        className="flex-shrink-0 border-t border-base-content/10 bg-base-100/95 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur"
      >
        <div className="flex items-center gap-2 px-3">
          <button
            type="button"
            onClick={() => go(index - 1)}
            aria-label="Previous version"
            className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-base-content/10 text-base-content/70 transition-colors hover:text-base-content"
          >
            <FaChevronLeft className="h-3 w-3" />
          </button>

          <div
            ref={railRef}
            className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {EVOLUTION_VERSIONS.map((entry, i) => {
              const active = i === index;
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-chip={i}
                  onClick={() => go(i)}
                  aria-pressed={active}
                  className={`relative flex-shrink-0 rounded-full px-3 py-1.5 text-left transition-colors ${
                    active
                      ? 'text-primary-content'
                      : 'bg-base-content/5 text-base-content/60 hover:text-base-content'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="evolution-chip"
                      transition={{
                        type: 'spring',
                        stiffness: 420,
                        damping: 34,
                      }}
                      className="absolute inset-0 rounded-full bg-primary"
                    />
                  )}
                  <span className="relative block text-[10px] tabular-nums opacity-70">
                    {i + 1}/{EVOLUTION_VERSIONS.length}
                  </span>
                  <span className="relative block whitespace-nowrap text-xs font-medium">
                    {entry.label}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => go(index + 1)}
            aria-label="Next version"
            className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-base-content/10 text-base-content/70 transition-colors hover:text-base-content"
          >
            <FaChevronRight className="h-3 w-3" />
          </button>
        </div>

        <div className="px-4 pt-1.5">
          <p className="truncate text-[11px] font-medium text-base-content/70">
            {version.date} — {version.label}
          </p>
          <p className="truncate text-[11px] text-base-content/50">
            {version.note}
          </p>
          <p className="truncate font-mono text-[10px] text-base-content/30">
            {version.commit}
          </p>
        </div>
      </motion.div>
    </div>
  );
};

export default EvolutionPage;
