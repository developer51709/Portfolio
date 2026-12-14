import { useEffect, useState } from 'react';
import {
  FaBroadcastTower,
  FaCalendarAlt,
  FaLink,
  FaUser,
} from 'react-icons/fa';
import DiscordMarkdown from '../discord-markdown';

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
 */

interface PanelContent {
  channel: string;
  about: string;
  schedule: Array<{ day: string; time: string; title: string }>;
  socials: Array<{ label: string; url: string }>;
}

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

const ExtensionPanelPage = () => {
  const [content, setContent] = useState<PanelContent | null>(null);
  const [tab, setTab] = useState<Tab>('about');

  useEffect(() => {
    let alive = true;

    void fetch(`${API_ORIGIN}/api/twitch/extension/panel`, {
      cache: 'no-store',
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (alive) setContent(data as PanelContent);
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

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-panel text-base-content">
      <div className="flex shrink-0 items-center gap-1.5 px-3 pt-3">
        {TABS.map((entry) => {
          const Icon = entry.icon;
          const active = tab === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-pressed={active}
              className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-[11px] font-medium ${
                active
                  ? 'bg-primary text-primary-content'
                  : 'bg-field text-base-content/60'
              }`}
            >
              <Icon className="h-3 w-3" />
              {entry.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {tab === 'about' ? (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
              {content?.channel ? `twitch.tv/${content.channel}` : 'Stream'}
            </p>
            <div className="text-xs leading-relaxed text-base-content/70">
              <DiscordMarkdown text={content?.about || 'Nothing here yet.'} />
            </div>
          </div>
        ) : null}

        {tab === 'schedule' ? (
          schedule.length > 0 ? (
            <ul className="space-y-2">
              {schedule.map((entry, index) => (
                <li
                  key={`${entry.day}-${index}`}
                  className="rounded-[var(--radius-field)] bg-field p-2.5"
                >
                  <p className="text-[11px] font-medium text-primary">
                    {entry.day}
                    {entry.time ? ` · ${entry.time}` : ''}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-base-content/70">
                    {entry.title || 'Stream'}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs leading-relaxed text-base-content/60">
              No streams are set yet.
            </p>
          )
        ) : null}

        {tab === 'socials' ? (
          socials.length > 0 ? (
            <ul className="space-y-1.5">
              {socials.map((entry) => (
                <li key={entry.label}>
                  <a
                    href={entry.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-field)] bg-field px-2.5 py-2 text-xs text-base-content/70"
                  >
                    <span className="truncate">{entry.label}</span>
                    <FaBroadcastTower className="h-3 w-3 shrink-0 text-primary" />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs leading-relaxed text-base-content/60">
              No socials are set yet.
            </p>
          )
        ) : null}
      </div>
    </div>
  );
};

export default ExtensionPanelPage;
