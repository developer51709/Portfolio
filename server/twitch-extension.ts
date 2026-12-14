/**
 * The Twitch panel extension.
 *
 * A panel extension is a page Twitch loads in an iframe below the stream and
 * in the About tab. Twitch signs the viewer in with a JWT that the extension
 * backend checks with the extension secret, so the panel can trust the
 * channel it is showing. The panel itself is public: it reads the About text,
 * the schedule and the socials the owner set in the console.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ScheduleEntry, SiteSettings, SocialKey } from './settings.ts';

/** The extension application, kept in the server's environment. */
export const extensionCredentials = (): {
  clientId: string;
  secret: string;
} => ({
  clientId: process.env.TWITCH_EXTENSION_CLIENT_ID ?? '',
  secret: process.env.TWITCH_EXTENSION_SECRET ?? '',
});

/** What Twitch puts in the JWT it hands the panel. */
export interface ExtensionAuth {
  channelId: string;
  opaqueUserId: string;
  role: string;
  exp: number;
}

const decode = (part: string): unknown => {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

/**
 * Check the JWT Twitch sends with `Twitch.ext.onAuthorized`.
 *
 * The signature is HMAC-SHA256 over the first two parts, keyed with the
 * extension secret, which the console shows in base64. A token that does not
 * match, or one that has expired, is refused.
 */
export function verifyExtensionJwt(
  token: string,
  secret: string,
  now = Date.now(),
): ExtensionAuth | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !secret) return null;

  const [header, payload, signature = ''] = parts;
  const expected = createHmac('sha256', Buffer.from(secret, 'base64'))
    .update(`${header}.${payload}`)
    .digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  const body = decode(payload ?? '') as Record<string, unknown> | null;
  if (!body) return null;

  const exp = typeof body.exp === 'number' ? body.exp : 0;
  if (exp * 1000 <= now) return null;

  return {
    channelId: String(body.channel_id ?? ''),
    opaqueUserId: String(body.opaque_user_id ?? ''),
    role: String(body.role ?? 'viewer'),
    exp,
  };
}

/** Names the Socials tab shows, in the order it shows them. */
const SOCIAL_LABELS: Partial<Record<SocialKey, string>> = {
  website: 'Website',
  twitch: 'Twitch',
  youtube: 'YouTube',
  x: 'X',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  discord: 'Discord',
  bluesky: 'Bluesky',
  linkedin: 'LinkedIn',
  spotify: 'Spotify',
  email: 'Email',
  mastodon: 'Mastodon',
  threads: 'Threads',
  facebook: 'Facebook',
  reddit: 'Reddit',
  telegram: 'Telegram',
  pinterest: 'Pinterest',
  snapchat: 'Snapchat',
  patreon: 'Patreon',
  soundcloud: 'SoundCloud',
  medium: 'Medium',
  dev: 'DEV',
  stackoverflow: 'Stack Overflow',
  udemy: 'Udemy',
  dribbble: 'Dribbble',
  behance: 'Behance',
  phone: 'Phone',
};

const SOCIAL_ORDER: SocialKey[] = [
  'website',
  'twitch',
  'youtube',
  'x',
  'instagram',
  'tiktok',
  'discord',
  'bluesky',
  'linkedin',
  'spotify',
  'email',
  'mastodon',
  'threads',
  'facebook',
  'reddit',
  'telegram',
  'pinterest',
  'snapchat',
  'patreon',
  'soundcloud',
  'medium',
  'dev',
  'stackoverflow',
  'udemy',
  'dribbble',
  'behance',
  'phone',
];

/** The site the panel links to when the website field is empty. */
const DEFAULT_WEBSITE = (process.env.PUBLIC_URL || 'https://nyxen.dev')
  .trim()
  .replace(/\/+$/, '');

/**
 * Turn a stored username into the profile link for its platform.
 *
 * Socials are saved as handles, not links, so each platform supplies its own
 * address shape. A value that is already a full link is kept as it is.
 */
const PROFILE_URLS: Partial<Record<SocialKey, (value: string) => string>> = {
  linkedin: (v) => `https://www.linkedin.com/in/${v}`,
  x: (v) => `https://x.com/${v}`,
  mastodon: (v) => {
    const [user, server] = v.replace(/^@/, '').split('@');
    return user && server ? `https://${server}/@${user}` : '';
  },
  facebook: (v) => `https://www.facebook.com/${v}`,
  instagram: (v) => `https://www.instagram.com/${v}`,
  reddit: (v) => `https://www.reddit.com/user/${v}`,
  threads: (v) => `https://www.threads.net/@${v.replace(/^@/, '')}`,
  youtube: (v) => `https://www.youtube.com/@${v.replace(/^@/, '')}`,
  udemy: (v) => `https://www.udemy.com/user/${v}`,
  dribbble: (v) => `https://dribbble.com/${v}`,
  behance: (v) => `https://www.behance.net/${v}`,
  medium: (v) => `https://medium.com/@${v.replace(/^@/, '')}`,
  dev: (v) => `https://dev.to/${v.replace(/^@/, '')}`,
  stackoverflow: (v) =>
    `https://stackoverflow.com/users/${v.replace(/^\//, '')}`,
  telegram: (v) => `https://t.me/${v.replace(/^@/, '')}`,
  tiktok: (v) => `https://www.tiktok.com/@${v.replace(/^@/, '')}`,
  twitch: (v) => `https://www.twitch.tv/${v}`,
  snapchat: (v) => `https://www.snapchat.com/add/${v}`,
  pinterest: (v) => `https://www.pinterest.com/${v}`,
  bluesky: (v) => `https://bsky.app/profile/${v.replace(/^@/, '')}`,
  patreon: (v) => `https://www.patreon.com/${v}`,
  spotify: (v) => `https://open.spotify.com/user/${v}`,
  soundcloud: (v) => `https://soundcloud.com/${v}`,
  email: (v) => `mailto:${v}`,
  phone: (v) => `tel:${v.replace(/\s+/g, '')}`,
};

/** A website value as a full address. */
const websiteUrl = (value: string): string => {
  if (/^https?:\/\//i.test(value)) return value;
  return `https://${value.replace(/^\/+/, '')}`;
};

/** What one row of the Socials tab needs: a label, a handle and a link. */
interface PanelSocial {
  key: SocialKey;
  label: string;
  handle: string;
  url: string;
}

/** The socials to show, with the website always first. */
function panelSocials(settings: SiteSettings): PanelSocial[] {
  const out: PanelSocial[] = [];

  const websiteValue = settings.social.website?.trim() || DEFAULT_WEBSITE;
  const website = websiteUrl(websiteValue);
  out.push({
    key: 'website',
    label: 'Website',
    handle: website.replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    url: website,
  });

  for (const key of SOCIAL_ORDER) {
    if (key === 'website') continue;
    const value = settings.social[key]?.trim() ?? '';
    if (!value) continue;
    const alreadyLink = /^(https?:\/\/|mailto:|tel:)/i.test(value);
    const build = PROFILE_URLS[key];
    const url = alreadyLink ? value : (build?.(value) ?? '');
    out.push({
      key,
      label: SOCIAL_LABELS[key] ?? key,
      handle: value,
      url,
    });
  }

  return out;
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** `2026-12-24` to `Thu, Dec 24`. */
const formatDate = (date: string): string => {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

/** `20:00` to `8:00 PM`. */
const formatTime = (time: string): string => {
  const [hourText, minuteText] = time.split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return time;
  const suffix = hour < 12 ? 'AM' : 'PM';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
};

/** One schedule row as the panel shows it. */
const scheduleCard = (entry: ScheduleEntry) => ({
  id: entry.id,
  kind: entry.kind,
  day:
    entry.kind === 'weekly'
      ? `Every ${WEEKDAY_NAMES[entry.weekday ?? 0]}`
      : formatDate(entry.date),
  time: entry.time ? formatTime(entry.time) : '',
  title: entry.title,
  note: entry.note,
});

/** Today as `YYYY-MM-DD`, in the server's local time. */
const todayKey = (): string => {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/**
 * Weekly streams first by day, then dated entries by date.
 *
 * Dated entries drop off once their day has passed, so old events, holidays
 * and cancelled days no longer show in the panel. Weekly streams keep
 * repeating, so they always stay.
 */
const panelSchedule = (entries: ScheduleEntry[], today = todayKey()) =>
  [...entries]
    .filter((entry) => entry.kind === 'weekly' || entry.date >= today)
    .sort((a, b) => {
      const rankA = a.kind === 'weekly' ? 0 : 1;
      const rankB = b.kind === 'weekly' ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      if (rankA === 0) return (a.weekday ?? 0) - (b.weekday ?? 0);
      return a.date.localeCompare(b.date);
    })
    .map(scheduleCard);

/**
 * What the panel shows. Public data only, so the iframe needs no sign-in.
 *
 * The palette rides along with the text, so the panel looks like the site even
 * though Twitch serves it from another origin.
 */
export function panelContent(settings: SiteSettings) {
  return {
    channel: settings.twitch.channel,
    about: settings.twitch.extension.about,
    schedule: panelSchedule(settings.twitch.extension.schedule),
    socials: panelSocials(settings),
    appearance: settings.appearance,
  };
}
