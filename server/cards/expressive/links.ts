/**
 * Social chips and link buttons, built from the site's social settings.
 *
 * The admin console already stores one value per platform, so the README reuses
 * them instead of asking for the same links twice.
 */
import type { SiteSettings } from '../../settings.ts';
import type { LinkButton, SocialLink } from './render.ts';

const SOCIALS: Array<{ key: string; label: string; icon: string }> = [
  { key: 'website', label: 'Website', icon: 'language' },
  { key: 'github', label: 'GitHub', icon: 'brand:github' },
  { key: 'discord', label: 'Discord', icon: 'brand:discord' },
  { key: 'x', label: 'X', icon: 'brand:x' },
  { key: 'linkedin', label: 'LinkedIn', icon: 'brand:linkedin' },
  { key: 'telegram', label: 'Telegram', icon: 'brand:telegram' },
  { key: 'youtube', label: 'YouTube', icon: 'brand:youtube' },
  { key: 'instagram', label: 'Instagram', icon: 'brand:instagram' },
  { key: 'reddit', label: 'Reddit', icon: 'brand:reddit' },
  { key: 'twitch', label: 'Twitch', icon: 'brand:twitch' },
  { key: 'spotify', label: 'Spotify', icon: 'brand:spotify' },
  { key: 'bluesky', label: 'Bluesky', icon: 'brand:bluesky' },
  { key: 'threads', label: 'Threads', icon: 'brand:threads' },
  { key: 'medium', label: 'Medium', icon: 'brand:medium' },
  { key: 'dev', label: 'DEV', icon: 'brand:devdotto' },
  {
    key: 'stackoverflow',
    label: 'Stack Overflow',
    icon: 'brand:stackoverflow',
  },
  { key: 'tiktok', label: 'TikTok', icon: 'brand:tiktok' },
  { key: 'email', label: 'Email', icon: 'mail' },
];

const MAX_SOCIALS = 5;

/** `mailto:` for the address field, `https://` for a bare host. */
function href(key: string, value: string): string {
  if (key === 'email') {
    return value.includes('@') ? `mailto:${value}` : value;
  }
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

export function socialLinks(settings: SiteSettings): SocialLink[] {
  const out: SocialLink[] = [];
  for (const social of SOCIALS) {
    const value = (settings.social as Record<string, string>)[
      social.key
    ]?.trim();
    if (!value) continue;
    out.push({
      label: social.label,
      icon: social.icon,
      url: href(social.key, value),
    });
    if (out.length === MAX_SOCIALS) break;
  }
  return out;
}

export function linkButtons(
  settings: SiteSettings,
  username: string,
): LinkButton[] {
  const out: LinkButton[] = [];
  const website = settings.social.website?.trim();
  if (website) {
    out.push({
      label: 'Website',
      icon: 'language',
      url: href('website', website),
      style: 'filled',
    });
  }
  out.push({
    label: 'All repositories',
    icon: 'brand:github',
    url: `https://github.com/${username}?tab=repositories`,
    style: 'tonal',
  });
  return out.slice(0, 3);
}
