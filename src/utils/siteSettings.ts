import type { SiteSettings } from '../interfaces/admin';
import type { ListeningSource } from '../interfaces/listening';

/**
 * `gitprofile.config.ts` plus the fields the runtime settings can override. The
 * compiled config is a plain object, so the listening block is described here
 * rather than in the ambient `Config` type.
 */
export type RuntimeConfig = Config & {
  listening?: {
    source?: ListeningSource;
    statsfm?: { username?: string };
  };
};

/**
 * Runtime settings from the admin console, merged over `gitprofile.config.ts`.
 *
 * The admin page stores only the fields the owner changed, and an empty string
 * means "not set", so merging keeps the compiled config for anything blank. The
 * result is a normal `Config`, which every component already understands.
 */
const filled = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

export function mergeSiteSettings(
  config: RuntimeConfig,
  settings: SiteSettings | null,
): RuntimeConfig {
  if (!settings) return config;

  const social = Object.entries(settings.social ?? {}).reduce<
    Record<string, string>
  >((result, [key, value]) => {
    const next = filled(value);
    if (next) result[key] = next;
    return result;
  }, {});

  const seoTitle = filled(settings.seo?.title);
  const seoDescription = filled(settings.seo?.description);
  const username = filled(settings.github?.username);
  const lanyardUserId = filled(settings.lanyard?.userId);

  return {
    ...config,
    github: username ? { ...config.github, username } : config.github,
    seo:
      seoTitle || seoDescription
        ? {
            ...config.seo,
            ...(seoTitle ? { title: seoTitle } : {}),
            ...(seoDescription ? { description: seoDescription } : {}),
          }
        : config.seo,
    social: { ...config.social, ...social },
    lanyard:
      lanyardUserId && config.lanyard
        ? { ...config.lanyard, userId: lanyardUserId }
        : config.lanyard,
    // The listening page labels itself before its first payload, so it needs to
    // know which service the console selected without waiting for a snapshot.
    listening: settings.listening?.source
      ? { ...config.listening, source: settings.listening.source }
      : config.listening,
  };
}

/** The page title and description crawlers see still come from the build. */
export function applySeo(settings: SiteSettings | null): void {
  if (!settings) return;

  const title = filled(settings.seo?.title);
  if (title) document.title = title;

  const description = filled(settings.seo?.description);
  if (!description) return;

  let meta = document.querySelector<HTMLMetaElement>(
    'meta[name="description"]',
  );
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'description';
    document.head.appendChild(meta);
  }
  meta.content = description;
}

/**
 * Fetch the public settings once at boot.
 *
 * Bounded by a short timeout: a slow or missing API must never hold the page
 * hostage, and a failure simply means "use the compiled config".
 */
export async function loadSiteSettings(
  timeoutMs = 2000,
): Promise<SiteSettings | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/site-settings', {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return null;
    return (await response.json()) as SiteSettings;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
