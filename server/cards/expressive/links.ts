/**
 * Links for the README cards.
 *
 * The links card reads its own list, edited in the admin page, so a profile
 * link no longer has to live on the Socials page. The old social settings still
 * fill the card when no link list is saved, so existing profiles keep working.
 */
import type { SiteSettings } from '../../settings.ts';
import type { LinkButton, LinkItem, SocialLink } from './render.ts';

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

/** The links card holds at most this many entries. */
export const LINK_LIMIT = 8;

/**
 * A safe address: `https://` for a bare host, `mailto:` for an address.
 * Unknown schemes, such as `javascript:`, are dropped.
 */
export function href(value: string): string {
  const url = value.trim();
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (/^mailto:/i.test(url)) return url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return '';
  if (url.includes('@') && !url.includes('/')) return `mailto:${url}`;
  return `https://${url}`;
}

/** The socials page entries, mapped to the links card shape. */
export function socialLinkItems(settings: SiteSettings): LinkItem[] {
  const out: LinkItem[] = [];
  for (const social of SOCIALS) {
    const value = (settings.social as Record<string, string>)[
      social.key
    ]?.trim();
    if (!value) continue;
    out.push({ icon: social.icon, label: social.label, url: value });
    if (out.length === 5) break;
  }
  return out;
}

/** The saved or edited link list, ready to draw. */
export function cardLinks(items: LinkItem[]): SocialLink[] {
  return items
    .filter((item) => item.label && item.url)
    .slice(0, LINK_LIMIT)
    .map((item) => ({
      label: item.label,
      icon: item.icon || 'link',
      url: href(item.url),
    }))
    .filter((item) => item.url);
}

/** Legacy links from the socials page, ready to draw. */
export function socialLinks(settings: SiteSettings): SocialLink[] {
  return cardLinks(socialLinkItems(settings));
}

/** The buttons card holds at most this many entries. */
export const BUTTON_LIMIT = 4;

/** The saved button list, ready to draw with safe addresses and styles. */
export function cardButtons(items: LinkButton[]): LinkButton[] {
  return items
    .filter((item) => item.label && item.url)
    .slice(0, BUTTON_LIMIT)
    .map((item): LinkButton => ({
      label: item.label,
      icon: item.icon || 'link',
      url: href(item.url),
      style: item.style === 'tonal' ? 'tonal' : 'filled',
    }))
    .filter((item) => item.url);
}

/**
 * Legacy: the website from the Socials page. Used only while no button list is
 * saved, so profiles made before the button editor keep their link.
 */
export function linkButtons(settings: SiteSettings): LinkButton[] {
  const website = href(settings.social.website ?? '');
  if (!website) return [];
  return [
    {
      label: 'Website',
      icon: 'language',
      url: website,
      style: 'filled',
    },
  ];
}
