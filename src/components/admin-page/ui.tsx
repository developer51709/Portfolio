import { ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FaCheck, FaTimes } from 'react-icons/fa';
import { radiiPath, shapeRadii, type ShapeName } from '../../utils/shapes';

/** The spring the Expressive Profile editor uses for its motion. */
export const spring = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 32,
  mass: 0.9,
};
export const bouncy = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 18,
};

/**
 * Draw an overlay at the end of `body`. The page nav sits above the admin
 * content, so overlays inside it need their own layer to cover the nav.
 */
export const Portal = ({ children }: { children: ReactNode }) => {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
};

export const inputClass =
  'w-full rounded-[14px] border-0 bg-field px-3.5 py-3 text-[15px] text-base-content placeholder:text-base-content/30 transition-[border-radius,box-shadow] duration-200 focus:rounded-[18px] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary';

export const labelClass =
  'block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40 mb-1.5';

const SOCIAL_LABELS: Record<string, string> = {
  stackoverflow: 'Stack Overflow',
  researchgate: 'ResearchGate',
  bluesky: 'Bluesky',
  x: 'X',
  dev: 'DEV',
  discord: 'Discord',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  twitch: 'Twitch',
};

export const socialLabel = (key: string): string =>
  SOCIAL_LABELS[key] ??
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^\w/, (c) => c.toUpperCase());

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      body?.error ?? `Request failed (${response.status})`,
    );
  }
  return body as T;
}

export const message = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong';

export interface ToastItem {
  id: number;
  tone: 'success' | 'error';
  text: string;
}

/** Save feedback that follows the eye: a stack at the bottom of the screen. */
export const Toasts = ({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: number) => void;
}) => (
  <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[80] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:items-end">
    <AnimatePresence>
      {items.map((item) => (
        <motion.div
          key={item.id}
          role="status"
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={spring}
          className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-full bg-panel py-2.5 pl-4 pr-2.5 text-sm shadow-2xl"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${
              item.tone === 'error' ? 'bg-error' : 'bg-success'
            }`}
          />
          <span className="flex-1 text-base-content">{item.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(item.id)}
            aria-label="Dismiss message"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-base-content/45 transition-colors hover:bg-tint hover:text-base-content"
          >
            <FaTimes className="h-3 w-3" />
          </button>
        </motion.div>
      ))}
    </AnimatePresence>
  </div>
);

export const Banner = ({
  tone,
  children,
}: {
  tone: 'error' | 'success';
  children: ReactNode;
}) => (
  <motion.div
    initial={{ opacity: 0, y: -6 }}
    animate={{ opacity: 1, y: 0 }}
    transition={spring}
    className={`rounded-[20px] px-4 py-3 text-sm ${
      tone === 'error'
        ? 'bg-error-soft text-error'
        : 'bg-success-soft text-success'
    }`}
  >
    {children}
  </motion.div>
);

/** A filled, rounded button with the expressive press and hover. */
export const PrimaryButton = ({
  children,
  type = 'button',
  disabled,
  onClick,
  className = '',
  'data-discord-login': discordLogin,
}: {
  children: ReactNode;
  type?: 'button' | 'submit';
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
  'data-discord-login'?: string;
}) => (
  <motion.button
    type={type}
    data-discord-login={discordLogin}
    disabled={disabled}
    onClick={onClick}
    whileTap={disabled ? undefined : { scale: 0.95, borderRadius: 16 }}
    whileHover={disabled ? undefined : { scale: 1.02 }}
    transition={bouncy}
    className={`inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-content transition-colors disabled:opacity-50 ${className}`}
  >
    {children}
  </motion.button>
);

/** A round tonal button, for icon actions. */
export const IconButton = ({
  label,
  children,
  onClick,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
}) => (
  <motion.button
    type="button"
    aria-label={label}
    title={label}
    onClick={onClick}
    whileTap={{ scale: 0.9, borderRadius: 14 }}
    whileHover={{ scale: 1.05 }}
    transition={bouncy}
    className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-full text-base-content/50 transition-colors hover:bg-tint hover:text-base-content"
  >
    {children}
  </motion.button>
);

export const Section = ({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) => (
  <section className="rounded-[28px] bg-panel p-5 /6 sm:p-6">
    <div className="mb-5 flex items-start gap-3.5">
      <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[16px] bg-primary-soft text-primary">
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="text-[17px] font-semibold leading-tight text-base-content">
          {title}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-base-content/50">
          {description}
        </p>
      </div>
    </div>
    {children}
  </section>
);

export const StatTile = ({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit: string;
}) => (
  <div className="rounded-[24px] bg-panel p-4 /6">
    <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
      {label}
    </p>
    <p className="text-2xl font-bold leading-none text-base-content">{value}</p>
    <p className="mt-1.5 text-xs text-base-content/50">{unit}</p>
  </div>
);

export const Field = ({
  label,
  hint,
  value,
  onChange,
  placeholder,
  maxLength,
  inputMode,
  counter,
  multiline,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  inputMode?: 'text' | 'numeric';
  counter?: boolean;
  multiline?: boolean;
}) => (
  <label className="grid gap-1.5">
    <span className="flex items-baseline justify-between gap-2 px-1">
      <span className="text-[13px] font-semibold text-base-content/65">
        {label}
      </span>
      {counter && maxLength ? (
        <span className="text-[11px] tabular-nums text-base-content/30">
          {value.length}/{maxLength}
        </span>
      ) : null}
    </span>
    {multiline ? (
      <textarea
        className={`${inputClass} min-h-[4.5rem] resize-none`}
        rows={2}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
      />
    ) : (
      <input
        className={inputClass}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        inputMode={inputMode}
        onChange={(event) => onChange(event.target.value)}
      />
    )}
    {hint ? (
      <span className="mt-1.5 block px-1 text-[11px] text-base-content/35">
        {hint}
      </span>
    ) : null}
  </label>
);

/** A group inside a settings sheet: a small heading over its controls. */
export const Group = ({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) => (
  <section className="grid gap-3">
    {title ? (
      <h3 className="px-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-base-content/45">
        {title}
      </h3>
    ) : null}
    {children}
  </section>
);

/** The avatar shapes, in the order the reference editor shows them. */
export const SHAPE_OPTIONS: Array<{ id: ShapeName; label: string }> = [
  { id: 'cookie', label: 'Cookie' },
  { id: 'cookie12', label: 'Cookie 12' },
  { id: 'clover', label: 'Clover' },
  { id: 'sunny', label: 'Sunny' },
  { id: 'flower', label: 'Flower' },
  { id: 'pill', label: 'Pill' },
  { id: 'soft', label: 'Soft' },
  { id: 'gem', label: 'Gem' },
];

/** The shape paths never change, so build each one once. */
const shapePaths = new Map<string, string>();
const shapePath = (id: string): string => {
  const known = shapePaths.get(id);
  if (known) return known;
  const path = radiiPath(shapeRadii(id as ShapeName));
  shapePaths.set(id, path);
  return path;
};

/** A row of shape tiles that draw the shape itself, not its name. */
export const ShapePicker = ({
  value,
  onChange,
  allowAuto,
  autoLabel = 'Auto',
}: {
  value: string;
  onChange: (value: string) => void;
  allowAuto?: boolean;
  autoLabel?: string;
}) => (
  <div className="flex flex-wrap gap-2">
    {allowAuto ? (
      <motion.button
        type="button"
        aria-pressed={!value}
        onClick={() => onChange('')}
        whileTap={{ scale: 0.94 }}
        transition={bouncy}
        className={`h-11 rounded-[14px] px-3.5 text-[13px] font-medium transition-colors ${
          value
            ? 'bg-field text-base-content/55 hover:text-base-content'
            : 'bg-primary-soft text-primary'
        }`}
      >
        {autoLabel}
      </motion.button>
    ) : null}
    {SHAPE_OPTIONS.map((shape) => {
      const selected = value === shape.id;
      return (
        <motion.button
          key={shape.id}
          type="button"
          title={shape.label}
          aria-label={shape.label}
          aria-pressed={selected}
          onClick={() => onChange(shape.id)}
          whileTap={{ scale: 0.85 }}
          whileHover={{ scale: 1.06 }}
          transition={bouncy}
          className={`grid h-11 w-11 place-items-center rounded-[14px] transition-colors ${
            selected
              ? 'bg-primary-soft text-primary'
              : 'bg-field text-base-content/45 hover:text-base-content/80'
          }`}
        >
          <svg viewBox="0 0 1000 1000" className="h-7 w-7" aria-hidden="true">
            <path d={shapePath(shape.id)} fill="currentColor" />
          </svg>
        </motion.button>
      );
    })}
  </div>
);

/** An expressive switch row: the whole row is the control. */
export const Toggle = ({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) => (
  <motion.button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    whileTap={{ scale: 0.985 }}
    transition={bouncy}
    className="flex min-h-12 w-full items-center justify-between gap-4 px-1 py-2 text-left"
  >
    <span className="min-w-0">
      <span className="block text-[15px] font-medium text-base-content">
        {label}
      </span>
      {hint ? (
        <span className="mt-0.5 block text-[11px] leading-relaxed text-base-content/40">
          {hint}
        </span>
      ) : null}
    </span>
    <span
      className={`flex h-8 w-[52px] flex-shrink-0 items-center rounded-full px-1 transition-colors duration-200 ${
        checked
          ? 'justify-end bg-primary'
          : 'justify-start bg-field ring-2 ring-inset ring-line'
      }`}
    >
      <motion.span
        layout
        transition={bouncy}
        className={`grid place-items-center rounded-full ${
          checked
            ? 'h-6 w-6 bg-primary-content text-primary'
            : 'ml-1 h-4 w-4 bg-base-content/35'
        }`}
      >
        {checked ? <FaCheck className="h-3 w-3" /> : null}
      </motion.span>
    </span>
  </motion.button>
);

/** A segmented control with a sliding highlight. */
export const Segmented = <T extends string>({
  options,
  value,
  onChange,
  className = '',
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) => {
  const id = useId();
  return (
    <div className={`flex rounded-full bg-field p-1 ${className}`}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={selected}
            className="relative flex-1 rounded-full px-3 py-2 text-xs font-medium"
          >
            {selected && (
              <motion.span
                layoutId={`segment-${id}`}
                transition={spring}
                className="absolute inset-0 rounded-full bg-primary"
              />
            )}
            <span
              className={`relative ${
                selected ? 'text-primary-content' : 'text-base-content/60'
              }`}
            >
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export const SaveRow = ({
  saving,
  savedAt,
  label = 'Save changes',
}: {
  saving: boolean;
  savedAt: string | null;
  label?: string;
}) => (
  <div className="flex flex-wrap items-center gap-3 pt-1">
    <PrimaryButton type="submit" disabled={saving}>
      {saving ? 'Saving…' : label}
    </PrimaryButton>
    {savedAt && (
      <motion.span
        initial={{ opacity: 0, x: -4 }}
        animate={{ opacity: 1, x: 0 }}
        className="text-xs text-success"
      >
        Saved at {savedAt}
      </motion.span>
    )}
  </div>
);

/**
 * A settings sheet: a bottom sheet on phones and a centred card on wider
 * screens, with a spring entrance, a sticky header and a scrolling body.
 */
export const Sheet = ({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) => {
  const reduce = useReducedMotion();
  const [leaving, setLeaving] = useState(false);

  const close = useCallback(() => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onClose, 200);
  }, [leaving, onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [close]);

  const animation = reduce
    ? { duration: 0 }
    : leaving
      ? { duration: 0.18 }
      : spring;

  const sheet = (
    <div className="fixed inset-0 z-[70] flex items-end justify-center pt-2 sm:items-center sm:p-4">
      <motion.button
        type="button"
        aria-label="Close"
        onClick={close}
        initial={{ opacity: 0 }}
        animate={{ opacity: leaving ? 0 : 1 }}
        transition={{ duration: 0.18 }}
        className="absolute inset-0 cursor-default scrim"
      />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 28, scale: 0.98 }}
        animate={
          leaving
            ? { opacity: 0, y: 20, scale: 0.98 }
            : { opacity: 1, y: 0, scale: 1 }
        }
        transition={animation}
        className="relative z-10 flex max-h-[calc(100dvh_-_0.5rem)] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] bg-panel shadow-[0_32px_80px_-32px_rgba(0,0,0,0.7)] sm:max-h-[85dvh] sm:rounded-[28px]"
      >
        <div className="flex items-center justify-between gap-4 py-3.5 pl-6 pr-3">
          <h2 className="text-2xl font-semibold leading-tight tracking-[-0.01em] text-base-content">
            {title}
          </h2>
          <IconButton label="Close" onClick={close}>
            <FaTimes className="h-4 w-4" />
          </IconButton>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto overscroll-contain px-5 pb-7 pt-2">
          {children}
        </div>
      </motion.div>
    </div>
  );

  return <Portal>{sheet}</Portal>;
};
