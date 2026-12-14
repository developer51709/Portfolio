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
];

/** A stored social value as a link the panel can open. */
const socialUrl = (key: SocialKey, value: string): string => {
  const text = value.trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (key === 'email') return `mailto:${text}`;
  return `https://${text.replace(/^@/, '')}`;
};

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

/** Weekly streams first by day, then dated entries by date. */
const panelSchedule = (entries: ScheduleEntry[]) =>
  [...entries]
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
  const socials = SOCIAL_ORDER.map((key) => ({
    label: SOCIAL_LABELS[key] ?? key,
    url: socialUrl(key, settings.social[key] ?? ''),
  })).filter((entry) => entry.url);

  return {
    channel: settings.twitch.channel,
    about: settings.twitch.extension.about,
    schedule: panelSchedule(settings.twitch.extension.schedule),
    socials,
    appearance: settings.appearance,
  };
}
