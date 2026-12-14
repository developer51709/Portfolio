import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AiFillInstagram, AiFillMediumSquare } from 'react-icons/ai';
import { CgDribbble } from 'react-icons/cg';
import {
  FaBehanceSquare,
  FaCalendarAlt,
  FaDev,
  FaDiscord,
  FaEnvelope,
  FaFacebook,
  FaGlobe,
  FaLink,
  FaLinkedin,
  FaMastodon,
  FaPatreon,
  FaPhone,
  FaPinterest,
  FaReddit,
  FaSnapchat,
  FaSoundcloud,
  FaSpotify,
  FaStackOverflow,
  FaTelegram,
  FaTwitch,
  FaUser,
  FaYoutube,
} from 'react-icons/fa';
import { FaBluesky, FaSquareThreads, FaTiktok } from 'react-icons/fa6';
import { SiUdemy, SiX } from 'react-icons/si';
import type { IconType } from 'react-icons';
import type { AppearanceSettings } from '../../interfaces/admin';
import { applyAppearance } from '../../utils/appearance';
import { fadeUp, press, spring, stagger } from '../../utils/motion';
import DiscordMarkdown from '../discord-markdown';
import SiteBackground from '../site-background';

/**
 * The Twitch panel extension.
 *
 * Twitch loads this page in an iframe below the stream and in the About tab,
 * so it has no site chrome and fits the 318px panel width. Three tabs let a
 * viewer read about the streamer, see the schedule and open the socials.
 *
 * The content is public. When Twitch hands the panel a token, the page sends
 * it to the server to check the channel; a failure only hides nothing, since
 * the panel shows the same public data either way.
 *
 * The About text goes through the site's own markdown renderer, so the same
 * bold, links, lists and quotes the streamer writes in the admin page show up
 * in the panel.
 *
 * The panel runs on Twitch's origin, so it gets the site's palette in the same
 * response as the text and applies it itself. The colours, the animated shapes
 * and the motion kit are the site's own, so the panel looks like part of it.
 */

type ScheduleKind = 'weekly' | 'event' | 'holiday' | 'cancelled';

interface PanelContent {
  channel: string;
  about: string;
  schedule: Array<{
    id: string;
    kind: ScheduleKind;
    day: string;
    time: string;
    title: string;
    note: string;
  }>;
  socials: Array<{
    key: string;
    label: string;
    handle: string;
    url: string;
  }>;
  appearance?: AppearanceSettings;
}

/** The platform logo for each social row, keyed like the saved social fields. */
const SOCIAL_ICONS: Record<string, IconType> = {
  website: FaGlobe,
  twitch: FaTwitch,
  youtube: FaYoutube,
  x: SiX,
  instagram: AiFillInstagram,
  tiktok: FaTiktok,
  discord: FaDiscord,
  bluesky: FaBluesky,
  linkedin: FaLinkedin,
  spotify: FaSpotify,
  email: FaEnvelope,
  mastodon: FaMastodon,
  threads: FaSquareThreads,
  facebook: FaFacebook,
  reddit: FaReddit,
  telegram: FaTelegram,
  pinterest: FaPinterest,
  snapchat: FaSnapchat,
  patreon: FaPatreon,
  soundcloud: FaSoundcloud,
  medium: AiFillMediumSquare,
  dev: FaDev,
  stackoverflow: FaStackOverflow,
  udemy: SiUdemy,
  dribbble: CgDribbble,
  behance: FaBehanceSquare,
  phone: FaPhone,
};

/** The small label that says what kind of schedule row this is. */
const KIND_BADGE: Record<ScheduleKind, { label: string; className: string }> = {
  weekly: { label: 'Weekly', className: 'bg-tint-strong text-base-content/60' },
  event: { label: 'Event', className: 'bg-primary-soft text-primary' },
  holiday: { label: 'Holiday', className: 'bg-accent-soft text-accent' },
  cancelled: { label: 'Cancelled', className: 'bg-error-soft text-error' },
};

type Tab = 'about' | 'schedule' | 'socials';

/** The part of the Twitch extension helper this page uses. */
interface TwitchExt {
  onAuthorized: (callback: (auth: { token: string }) => void) => void;
}

/**
 * The site the panel reads from.
 *
 * On the site itself this is empty, so the request stays same-origin. The
 * Twitch build bakes in the public site, because the panel runs in an iframe on
 * Twitch's CDN and cannot use a relative path.
 */
const API_ORIGIN = String(import.meta.env.VITE_PANEL_API_ORIGIN ?? '').replace(
  /\/+$/,
  '',
);

const TABS: Array<{ id: Tab; label: string; icon: typeof FaUser }> = [
  { id: 'about', label: 'About', icon: FaUser },
  { id: 'schedule', label: 'Schedule', icon: FaCalendarAlt },
  { id: 'socials', label: 'Socials', icon: FaLink },
];

/** Children of a list rise in order, like the site's own lists. */
const listVariants = { hidden: {}, show: { transition: stagger() } };

const ExtensionPanelPage = () => {
  const [content, setContent] = useState<PanelContent | null>(null);
  const [tab, setTab] = useState<Tab>('about');
  const reduce = useReducedMotion();

  useEffect(() => {
    let alive = true;

    void fetch(`${API_ORIGIN}/api/twitch/extension/panel`, {
      cache: 'no-store',
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!alive) return;
        const panel = data as PanelContent | null;
        // The palette comes with the text; the CSS tokens update at once.
        if (panel?.appearance) applyAppearance(panel.appearance);
        setContent(panel);
      })
      .catch(() => {
        // The panel keeps its empty state; Twitch reloads it with the page.
      });

    return () => {
      alive = false;
    };
  }, []);

  // Twitch signs the viewer in when the panel is inside its iframe. The check
  // is best effort: the panel shows public data, so a failure changes nothing.
  useEffect(() => {
    const ext = (window as unknown as { Twitch?: { ext?: TwitchExt } }).Twitch
      ?.ext;
    if (!ext?.onAuthorized) return;

    ext.onAuthorized(({ token }) => {
      void fetch(`${API_ORIGIN}/api/twitch/extension/verify`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      }).catch(() => {});
    });
  }, []);

  const schedule = content?.schedule ?? [];
  const socials = content?.socials ?? [];
  const list = reduce ? undefined : listVariants;
  const item = reduce ? undefined : fadeUp;

  return (
    <div className="relative isolate flex h-dvh min-h-0 flex-col overflow-hidden bg-base-100 text-base-content">
      <SiteBackground />
      <div className="relative z-[1] flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 px-3 pt-3">
          {TABS.map((entry) => {
            const Icon = entry.icon;
            const active = tab === entry.id;
            return (
              <motion.button
                key={entry.id}
                type="button"
                onClick={() => setTab(entry.id)}
                aria-pressed={active}
                whileTap={reduce ? undefined : press}
                className={`relative inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-[11px] font-medium transition-colors duration-200 ${
                  active
                    ? 'text-primary-content'
                    : 'text-base-content/60 hover:text-base-content'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="extension-panel-tab"
                    transition={spring}
                    className="absolute inset-0 rounded-full bg-primary"
                  />
                )}
                <Icon className="relative h-3 w-3" />
                <span className="relative">{entry.label}</span>
              </motion.button>
            );
          })}
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-3 py-3">
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              variants={reduce ? undefined : fadeUp}
              initial={reduce ? false : 'hidden'}
              animate="show"
              exit={
                reduce
                  ? undefined
                  : {
                      opacity: 0,
                      y: -6,
                      transition: { duration: 0.12 },
                    }
              }
              className="min-h-0 flex-1 overflow-y-auto"
            >
              {tab === 'about' ? (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
                    {content?.channel
                      ? `twitch.tv/${content.channel}`
                      : 'Stream'}
                  </p>
                  <div className="text-xs leading-relaxed text-base-content/70">
                    <DiscordMarkdown
                      text={content?.about || 'Nothing here yet.'}
                    />
                  </div>
                </div>
              ) : null}

              {tab === 'schedule' ? (
                schedule.length > 0 ? (
                  <motion.ul
                    variants={list}
                    initial={reduce ? undefined : 'hidden'}
                    animate="show"
                    className="space-y-2"
                  >
                    {schedule.map((entry) => {
                      const badge = KIND_BADGE[entry.kind];
                      const cancelled = entry.kind === 'cancelled';
                      return (
                        <motion.li
                          key={entry.id}
                          variants={item}
                          className="rounded-[var(--radius-field)] bg-field p-2.5"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            <p className="text-[11px] font-medium text-primary">
                              {entry.day}
                              {entry.time ? ` · ${entry.time}` : ''}
                            </p>
                          </div>
                          <p
                            className={`mt-0.5 text-xs leading-relaxed ${
                              cancelled
                                ? 'line-through text-base-content/45'
                                : 'text-base-content/70'
                            }`}
                          >
                            {entry.title ||
                              (cancelled ? 'No stream' : 'Stream')}
                          </p>
                          {entry.note ? (
                            <p className="mt-0.5 text-[11px] leading-relaxed text-base-content/50">
                              {entry.note}
                            </p>
                          ) : null}
                        </motion.li>
                      );
                    })}
                  </motion.ul>
                ) : (
                  <p className="text-xs leading-relaxed text-base-content/60">
                    No streams are set yet.
                  </p>
                )
              ) : null}

              {tab === 'socials' ? (
                socials.length > 0 ? (
                  <motion.ul
                    variants={list}
                    initial={reduce ? undefined : 'hidden'}
                    animate="show"
                    className="space-y-1.5"
                  >
                    {socials.map((entry) => {
                      const Icon = SOCIAL_ICONS[entry.key] ?? FaGlobe;
                      const row = (
                        <>
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                            <Icon className="h-3 w-3" />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-xs text-base-content/70">
                            {entry.label}
                          </span>
                          {entry.handle ? (
                            <span className="max-w-[45%] truncate text-[10px] text-base-content/40">
                              {entry.handle}
                            </span>
                          ) : null}
                        </>
                      );
                      const className =
                        'flex items-center gap-2 rounded-[var(--radius-field)] bg-field px-2.5 py-2';
                      return (
                        <motion.li key={entry.key} variants={item}>
                          {entry.url ? (
                            <a
                              href={entry.url}
                              target="_blank"
                              rel="noreferrer"
                              className={className}
                            >
                              {row}
                            </a>
                          ) : (
                            <div className={className}>{row}</div>
                          )}
                        </motion.li>
                      );
                    })}
                  </motion.ul>
                ) : (
                  <p className="text-xs leading-relaxed text-base-content/60">
                    No socials are set yet.
                  </p>
                )
              ) : null}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

export default ExtensionPanelPage;
