import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { FaCheck, FaEyeDropper } from 'react-icons/fa';

/**
 * Colour picker popover, ported from the Niko dashboard's ColorPicker.
 *
 * HSV is the internal source of truth, so dragging through pure black or white
 * keeps the hue. The caller stores six-digit lowercase hex.
 */

interface Hsva {
  h: number;
  s: number;
  v: number;
  a: number;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const clamp = (n: number, min = 0, max = 100) =>
  Math.min(max, Math.max(min, n));
const round = (n: number, digits = 0) => {
  const p = 10 ** digits;
  return Math.round(n * p) / p;
};

function hsvaToRgba({ h, s, v, a }: Hsva): Rgba {
  const hh = (((h % 360) + 360) % 360) / 60;
  const ss = s / 100;
  const vv = v / 100;
  const c = vv * ss;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = vv - c;
  const segments: ReadonlyArray<readonly [number, number, number]> = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const [r, g, b] = segments[Math.floor(hh) % 6] ?? segments[0]!;
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
    a,
  };
}

function rgbaToHsva({ r, g, b, a }: Rgba): Hsva {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rr) h = 60 * (((gg - bb) / d) % 6);
    else if (max === gg) h = 60 * ((bb - rr) / d + 2);
    else h = 60 * ((rr - gg) / d + 4);
  }
  if (h < 0) h += 360;
  return {
    h: round(h, 1),
    s: max === 0 ? 0 : round((d / max) * 100, 1),
    v: round(max * 100, 1),
    a,
  };
}

const hex2 = (n: number) =>
  Math.round(clamp(n, 0, 255))
    .toString(16)
    .padStart(2, '0');

const rgbaToHex = ({ r, g, b }: Rgba): string =>
  `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Parses `#rgb` and `#rrggbb`; the `#` is optional. */
function parseHex(input: string): Rgba | null {
  const raw = input.trim().replace(/^#/, '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return null;
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
    a: 1,
  };
}

/** WCAG luminance, so the tick over a swatch stays readable. */
function isLightColor({ r, g, b }: Rgba) {
  const channel = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b) > 0.45;
}

/** Maps a pointer event to 0..1 coordinates inside `el`. */
function pointerRatio(
  el: HTMLElement,
  event: { clientX: number; clientY: number },
) {
  const rect = el.getBoundingClientRect();
  return {
    x:
      rect.width === 0
        ? 0
        : clamp((event.clientX - rect.left) / rect.width, 0, 1),
    y:
      rect.height === 0
        ? 0
        : clamp((event.clientY - rect.top) / rect.height, 0, 1),
  };
}

function useDrag(
  onMove: (
    el: HTMLElement,
    event: { clientX: number; clientY: number },
  ) => void,
  disabled?: boolean,
) {
  const [dragging, setDragging] = useState(false);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || event.button !== 0) return;
      const el = event.currentTarget;
      el.setPointerCapture(event.pointerId);
      setDragging(true);
      el.focus();
      onMove(el, event);
    },
    [disabled, onMove],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      event.preventDefault();
      onMove(event.currentTarget, event);
    },
    [dragging, onMove],
  );

  const stop = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
  }, []);

  return {
    dragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: stop,
      onPointerCancel: stop,
    },
  };
}

/** Arrow/Page stepping shared by the canvas and the hue rail. */
function arrowStep(key: string, step: number) {
  switch (key) {
    case 'ArrowLeft':
      return { dx: -step, dy: 0 };
    case 'ArrowRight':
      return { dx: step, dy: 0 };
    case 'ArrowUp':
      return { dx: 0, dy: step };
    case 'ArrowDown':
      return { dx: 0, dy: -step };
    default:
      return null;
  }
}

const thumbClass =
  'pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-md ring-1 ring-black/20';

function SaturationCanvas({
  hsva,
  onChange,
  disabled,
}: {
  hsva: Hsva;
  onChange: (next: { s: number; v: number }) => void;
  disabled?: boolean;
}) {
  const apply = useCallback(
    (el: HTMLElement, event: { clientX: number; clientY: number }) => {
      const { x, y } = pointerRatio(el, event);
      onChange({ s: round(x * 100, 1), v: round((1 - y) * 100, 1) });
    },
    [onChange],
  );
  const { dragging, handlers } = useDrag(apply, disabled);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      onChange(event.key === 'Home' ? { s: 0, v: 100 } : { s: 100, v: 100 });
      return;
    }
    const delta = arrowStep(event.key, event.shiftKey ? 10 : 1);
    if (!delta) return;
    event.preventDefault();
    onChange({ s: clamp(hsva.s + delta.dx), v: clamp(hsva.v + delta.dy) });
  };

  const { r, g, b } = hsvaToRgba(hsva);

  return (
    <div
      role="slider"
      aria-label="Saturation and brightness"
      aria-valuetext={`Saturation ${Math.round(hsva.s)}%, brightness ${Math.round(hsva.v)}%`}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={onKeyDown}
      {...handlers}
      className={`relative h-36 w-full touch-none rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
        dragging ? 'cursor-grabbing' : 'cursor-crosshair'
      }`}
      style={{ backgroundColor: `hsl(${hsva.h} 100% 50%)` }}
    >
      <span className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-white to-transparent" />
      <span className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-t from-black to-transparent" />
      <span
        className={thumbClass}
        style={{
          left: `clamp(8px, ${hsva.s}%, calc(100% - 8px))`,
          top: `clamp(8px, ${100 - hsva.v}%, calc(100% - 8px))`,
          backgroundColor: `rgb(${r} ${g} ${b})`,
        }}
      />
    </div>
  );
}

function HueRail({
  hue,
  onChange,
  disabled,
}: {
  hue: number;
  onChange: (hue: number) => void;
  disabled?: boolean;
}) {
  const apply = useCallback(
    (el: HTMLElement, event: { clientX: number; clientY: number }) => {
      onChange(round(pointerRatio(el, event).x * 360, 1));
    },
    [onChange],
  );
  const { dragging, handlers } = useDrag(apply, disabled);

  return (
    <div
      role="slider"
      aria-label="Hue"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hue)}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(event) => {
        if (disabled) return;
        const delta = arrowStep(event.key, event.shiftKey ? 10 : 1);
        if (!delta) return;
        event.preventDefault();
        onChange((((hue + delta.dx) % 360) + 360) % 360);
      }}
      {...handlers}
      className={`relative h-3 w-full touch-none rounded-full bg-[linear-gradient(to_right,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000)] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
        dragging ? 'cursor-grabbing' : 'cursor-pointer'
      }`}
    >
      <span
        className={`${thumbClass} h-4 w-4`}
        style={{ left: `calc(8px + (100% - 16px) * ${round(hue / 360, 4)})` }}
      />
    </div>
  );
}

function HexField({
  hex,
  onCommit,
  disabled,
}: {
  hex: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = (draft ?? hex).replace(/^#/, '').toUpperCase();

  const commit = (raw: string) => {
    setDraft(null);
    if (parseHex(raw)) onCommit(raw.startsWith('#') ? raw : `#${raw}`);
  };

  return (
    <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-base-content/5 px-2.5 py-1.5">
      <span aria-hidden="true" className="text-xs text-base-content/35">
        #
      </span>
      <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        value={shown}
        disabled={disabled}
        aria-label="Hex colour"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit(event.currentTarget.value);
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-sm uppercase tracking-wider text-base-content focus:outline-none"
      />
    </label>
  );
}

export interface ColorPickerProps {
  /** Colour as a hex string, with or without `#`. */
  value: string;
  /** Fires with `#rrggbb` on every change. */
  onChange: (hex: string) => void;
  /** Names the trigger and the dialog, e.g. "seed colour". */
  label: string;
  /** Preset swatches under the fields. */
  swatches?: string[];
  disabled?: boolean;
}

export const ColorPicker = ({
  value,
  onChange,
  label,
  swatches = [],
  disabled,
}: ColorPickerProps) => {
  const parsed = parseHex(value);
  const [hsva, setHsva] = useState<Hsva>(() =>
    rgbaToHsva(parsed ?? parseHex('#ff5ca8')!),
  );
  const hex = rgbaToHex(hsvaToRgba(hsva));

  // Adopt a new outside value unless it matches what this picker just emitted.
  if (parsed && rgbaToHex(parsed).toLowerCase() !== hex.toLowerCase()) {
    setHsva((previous) => {
      const next = rgbaToHsva(parsed);
      return { ...next, h: next.s === 0 || next.v === 0 ? previous.h : next.h };
    });
  }

  const commit = (next: Hsva) => {
    setHsva(next);
    onChange(rgbaToHex(hsvaToRgba(next)));
  };
  const patch = (value: Partial<Hsva>) => commit({ ...hsva, ...value });

  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const dropperSupported = useMemo(
    () => typeof window !== 'undefined' && 'EyeDropper' in window,
    [],
  );

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // Anchor the panel to its trigger, flipping above and clamping in view.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const anchor = trigger.getBoundingClientRect();
      const size = panel.getBoundingClientRect();
      const gap = 8;
      const pad = 12;
      let top = anchor.bottom + gap;
      if (
        top + size.height > window.innerHeight - pad &&
        anchor.top - gap - size.height >= pad
      ) {
        top = anchor.top - gap - size.height;
      }
      const left = Math.min(
        Math.max(pad, anchor.left),
        Math.max(pad, window.innerWidth - size.width - pad),
      );
      setPosition({ top: Math.max(pad, top), left });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>('[role="slider"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        panelRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, close]);

  const pickFromScreen = async () => {
    const Ctor = (
      window as unknown as {
        EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
      }
    ).EyeDropper;
    if (!Ctor) return;
    try {
      const result = await new Ctor().open();
      const picked = parseHex(result.sRGBHex);
      if (picked) {
        const next = rgbaToHsva(picked);
        commit({ ...next, h: next.s === 0 || next.v === 0 ? hsva.h : next.h });
      }
    } catch {
      // The user dismissed the eyedropper; nothing to report.
    }
  };

  const panel = open
    ? createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={`Choose ${label}`}
          className="fixed z-[95] w-[17.5rem] rounded-2xl border border-base-content/10 bg-base-200 p-3 shadow-2xl"
          style={{
            top: position?.top ?? 0,
            left: position?.left ?? 0,
            visibility: position ? 'visible' : 'hidden',
          }}
        >
          <SaturationCanvas
            hsva={hsva}
            disabled={disabled}
            onChange={(next) => patch(next)}
          />
          <div className="mt-3">
            <HueRail
              hue={hsva.h}
              disabled={disabled}
              onChange={(h) => patch({ h })}
            />
          </div>
          <div className="mt-3 flex items-center gap-2">
            <HexField
              hex={hex}
              disabled={disabled}
              onCommit={(next) => {
                const picked = parseHex(next);
                if (picked) {
                  const converted = rgbaToHsva(picked);
                  commit({
                    ...converted,
                    h:
                      converted.s === 0 || converted.v === 0
                        ? hsva.h
                        : converted.h,
                  });
                }
              }}
            />
            {dropperSupported && (
              <button
                type="button"
                onClick={() => void pickFromScreen()}
                disabled={disabled}
                aria-label="Pick a colour from the screen"
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-base-content/5 text-base-content/50 transition-colors hover:text-base-content disabled:opacity-50"
              >
                <FaEyeDropper className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {swatches.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-base-content/10 pt-3">
              {swatches.map((swatch) => {
                const selected =
                  swatch.toLowerCase() === hex.slice(0, 7).toLowerCase();
                const mark = parseHex(swatch);
                const dark = mark ? isLightColor(mark) : false;
                return (
                  <button
                    key={swatch}
                    type="button"
                    disabled={disabled}
                    aria-label={swatch}
                    aria-pressed={selected}
                    onClick={() => {
                      if (mark) {
                        const next = rgbaToHsva(mark);
                        commit({
                          ...next,
                          h: next.s === 0 || next.v === 0 ? hsva.h : next.h,
                        });
                      }
                    }}
                    style={{ backgroundColor: swatch }}
                    className="grid h-6 w-6 place-items-center rounded-full shadow-[inset_0_0_0_1px_rgba(255,255,255,0.18)] transition-transform hover:scale-110"
                  >
                    <FaCheck
                      className={`h-2.5 w-2.5 ${
                        selected ? 'opacity-100' : 'opacity-0'
                      } ${dark ? 'text-black/80' : 'text-white'}`}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Choose ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className="flex flex-shrink-0 items-center gap-2 rounded-xl border border-base-content/10 bg-base-content/5 py-1.5 pl-1.5 pr-3 transition-colors hover:border-primary/40 disabled:opacity-50"
      >
        <span
          className="h-6 w-6 rounded-lg shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)]"
          style={{ backgroundColor: hex }}
          aria-hidden="true"
        />
        <span className="font-mono text-xs uppercase tracking-wide text-base-content/70">
          {hex.replace(/^#/, '')}
        </span>
      </button>
      {panel}
    </>
  );
};
