import { ReactNode } from 'react';

export const inputClass =
  'w-full rounded-xl bg-base-content/5 border border-base-content/10 px-3 py-2 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:border-primary/60';

export const labelClass =
  'block text-[11px] font-medium uppercase tracking-widest text-base-content/40 mb-1.5';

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

export const Banner = ({
  tone,
  children,
}: {
  tone: 'error' | 'success';
  children: ReactNode;
}) => (
  <div
    className={`rounded-xl border px-4 py-3 text-sm ${
      tone === 'error'
        ? 'border-error/40 bg-error/10 text-error'
        : 'border-success/40 bg-success/10 text-success'
    }`}
  >
    {children}
  </div>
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
  <section className="card card-body shadow-xl p-5 sm:p-6">
    <div className="flex items-start gap-3 mb-5">
      <span className="flex items-center justify-center w-9 h-9 rounded-xl bg-primary/10 text-primary flex-shrink-0">
        {icon}
      </span>
      <div>
        <h2 className="text-sm font-semibold text-base-content">{title}</h2>
        <p className="text-xs text-base-content/50 mt-0.5">{description}</p>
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
  <div className="card card-body shadow-xl p-4">
    <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-2">
      {label}
    </p>
    <p className="text-2xl font-bold text-base-content leading-none">{value}</p>
    <p className="text-xs text-base-content/50 mt-1">{unit}</p>
  </div>
);

export const SaveRow = ({
  saving,
  savedAt,
  label = 'Save changes',
}: {
  saving: boolean;
  savedAt: string | null;
  label?: string;
}) => (
  <div className="flex items-center gap-3 pt-1">
    <button
      type="submit"
      className="btn btn-primary btn-sm rounded-full px-5"
      disabled={saving}
    >
      {saving ? 'Saving…' : label}
    </button>
    {savedAt && (
      <span className="text-xs text-success">Saved at {savedAt}</span>
    )}
  </div>
);
