import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  FaCheck,
  FaCopy,
  FaDiscord,
  FaGamepad,
  FaSpotify,
} from 'react-icons/fa';
import { DISCORD_NAME_FONTS } from '../../constants/discordNameFonts';
import { useDiscordProfile } from '../../hooks/useDiscordProfile';
import { useLanyard } from '../../hooks/useLanyard';
import { DiscordStatus, LanyardDiscordUser } from '../../interfaces/lanyard';
import { SocialLink } from '../../interfaces/social-link';
import { skeleton } from '../../utils';
import DiscordBadges from '../discord-badges';
import DiscordMarkdown from '../discord-markdown';

interface DiscordProfileProps {
  link: SocialLink;
}

const STATUS_PRESENTATION: Record<
  DiscordStatus,
  { label: string; dot: string; chip: string; icon: string }
> = {
  online: {
    label: 'Online',
    dot: 'bg-[#23a55a]',
    chip: 'bg-[#23a55a]/15 text-[#57f287]',
    icon: '/discord-status/status_online.png',
  },
  idle: {
    label: 'Idle',
    dot: 'bg-[#f0b232]',
    chip: 'bg-[#f0b232]/15 text-[#fee75c]',
    icon: '/discord-status/status_idle.png',
  },
  dnd: {
    label: 'Do Not Disturb',
    dot: 'bg-[#f23f43]',
    chip: 'bg-[#f23f43]/15 text-[#ff8f8f]',
    icon: '/discord-status/status_dnd.png',
  },
  offline: {
    label: 'Offline',
    dot: 'bg-[#80848e]',
    chip: 'bg-white/5 text-base-content/55',
    icon: '/discord-status/status_offline.png',
  },
};

const ACTIVITY_LABELS: Record<number, string> = {
  0: 'Playing',
  1: 'Streaming',
  2: 'Listening',
  3: 'Watching',
  5: 'Competing',
};

function statusPresentation(status: DiscordStatus, streaming: boolean) {
  if (streaming) {
    return {
      label: 'Streaming',
      dot: 'bg-[#a78bfa]',
      chip: 'bg-[#5865f2]/20 text-[#c0c8ff]',
      icon: '/discord-status/status_streaming.png',
    };
  }
  return STATUS_PRESENTATION[status] ?? STATUS_PRESENTATION.offline;
}

function avatarUrl(user: LanyardDiscordUser): string {
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=256`;
  }
  const fallback = Number.parseInt(user.discriminator || '0', 10) % 5;
  return `https://cdn.discordapp.com/embed/avatars/${Number.isNaN(fallback) ? 0 : fallback}.png`;
}

function decorationUrl(user: LanyardDiscordUser): string | null {
  const asset = user.avatar_decoration_data?.asset;
  return asset
    ? `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?size=256`
    : null;
}

/** Banner image when the profile has one, the profile colour otherwise. */
function bannerBackground(
  userId: string,
  banner: string | null,
  color: string | null,
): CSSProperties {
  if (banner) {
    const extension = banner.startsWith('a_') ? 'gif' : 'png';
    return {
      backgroundImage: `url("https://cdn.discordapp.com/banners/${userId}/${encodeURIComponent(banner)}.${extension}?size=480")`,
    };
  }
  const safeColor = color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#5865f2';
  return {
    backgroundImage: `linear-gradient(135deg, ${safeColor} 0%, #2b2d31 100%)`,
  };
}

/**
 * The popup only reuses Discord's own name colour and font. The card at the
 * top of the site draws the full Nitro effect; the compact sheet keeps the
 * identity readable without pulling in that extra animation.
 */
function displayNameStyle(
  styles: LanyardDiscordUser['display_name_styles'],
): CSSProperties {
  const style: CSSProperties = {};
  const font = styles?.font_id ? DISCORD_NAME_FONTS[styles.font_id] : undefined;
  if (font) style.fontFamily = font.family;
  const color = styles?.colors?.find((value) => Number.isInteger(value));
  if (color !== undefined) {
    style.color = `#${color.toString(16).padStart(6, '0')}`;
  }
  return style;
}

const DiscordActions = ({
  profileUrl,
  username,
  copied,
  onCopy,
}: {
  profileUrl: string;
  username: string;
  copied: boolean;
  onCopy: () => void;
}) => (
  <div className="mt-4 grid grid-cols-2 gap-2">
    <a
      href={profileUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="btn btn-primary w-full gap-2 px-3"
    >
      <FaDiscord className="h-4 w-4 shrink-0" aria-hidden="true" />
      Open in Discord
    </a>
    <button
      type="button"
      onClick={onCopy}
      disabled={!username}
      className="btn btn-outline w-full gap-2 px-3"
      aria-label={copied ? 'Discord username copied' : 'Copy Discord username'}
    >
      {copied ? (
        <FaCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <FaCopy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      {copied ? 'Copied' : 'Copy username'}
    </button>
  </div>
);

const DiscordProfileSkeleton = () => (
  <div className="mt-4" aria-hidden="true">
    <div className="relative">
      {skeleton({
        widthCls: 'w-full',
        heightCls: 'h-24',
        shape: 'rounded-xl',
      })}
      <div className="absolute -bottom-8 left-4">
        {skeleton({
          widthCls: 'w-[68px]',
          heightCls: 'h-[68px]',
          shape: 'rounded-full',
        })}
      </div>
    </div>
    <div className="ml-24 mt-3 space-y-2">
      {skeleton({ widthCls: 'w-28', heightCls: 'h-4', shape: 'rounded' })}
      {skeleton({ widthCls: 'w-20', heightCls: 'h-3', shape: 'rounded' })}
    </div>
    <div className="mt-5 space-y-2">
      {skeleton({
        widthCls: 'w-full',
        heightCls: 'h-20',
        shape: 'rounded-xl',
      })}
      {skeleton({ widthCls: 'w-20', heightCls: 'h-4', shape: 'rounded' })}
    </div>
  </div>
);

/**
 * The Discord-specific social popup shown when Discord is a social button
 * rather than the hero card. It reads the same Lanyard presence and profile
 * enrichment as the hero card, so both views show the same live identity.
 */
const DiscordProfile = ({ link }: DiscordProfileProps) => {
  const userId =
    link.apiHandle ||
    /discord\.com\/users\/(\d+)/.exec(link.href)?.[1] ||
    undefined;
  const { presence, loading } = useLanyard(userId);
  const meta = useDiscordProfile(userId);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const username = (
    presence?.discord_user.username || link.value.replace(/^@/, '')
  ).trim();
  const profileUrl = presence
    ? `https://discord.com/users/${presence.discord_user.id}`
    : link.href;

  const copyUsername = () => {
    if (!username || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(username)
      .then(() => setCopied(true))
      .catch(() => {
        // Clipboard access can be blocked by browser permissions.
      });
  };

  if (loading) return <DiscordProfileSkeleton />;

  if (!presence) {
    return (
      <>
        <div className="glass-surface mt-4 flex items-center gap-3 rounded-[12px] p-3.5">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#5865f2]/15 text-xl text-[#8ea1ff]"
            aria-hidden="true"
          >
            <FaDiscord />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/45">
              Discord
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-base-content">
              {link.value}
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-base-content/50">
          Live presence is unavailable right now. Open Discord to view this
          profile.
        </p>
        <DiscordActions
          profileUrl={profileUrl}
          username={username}
          copied={copied}
          onCopy={copyUsername}
        />
      </>
    );
  }

  const user = presence.discord_user;
  const displayName = user.global_name || user.display_name || user.username;
  const isStreaming = presence.activities.some(
    (activity) => activity.type === 1,
  );
  const status = statusPresentation(presence.discord_status, isStreaming);
  const bio = (meta?.bio || presence.kv?.bio || '').trim();
  const pronouns = meta?.pronouns?.trim();
  const clan = user.primary_guild;
  const hasClan = Boolean(clan?.tag && clan.badge && clan.identity_guild_id);
  const decoration = decorationUrl(user);
  const spotify = presence.listening_to_spotify ? presence.spotify : null;
  const activity = presence.activities.find(
    (item) => item.type !== 4 && item.name !== 'Spotify',
  );
  const activityDetail = activity
    ? [activity.details, activity.state].find((line) =>
        Boolean(line && line !== activity.name),
      )
    : null;

  return (
    <>
      <div className="mt-4">
        <div
          className="relative h-24 overflow-hidden rounded-xl bg-[#23272a] ring-1 ring-white/10"
          style={bannerBackground(
            user.id,
            meta?.banner ?? null,
            meta?.bannerColor ?? null,
          )}
          aria-hidden="true"
        >
          <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/5 to-transparent" />
        </div>

        <div className="-mt-10 flex items-end justify-between gap-3 px-4">
          <span className="discord-status-avatar social-discord-avatar shrink-0">
            <span className="discord-status-avatar-art">
              <span className="discord-status-avatar-art-inner">
                <img
                  src={avatarUrl(user)}
                  alt=""
                  className="discord-avatar ring-4 ring-[var(--color-card)]"
                />
                {decoration && (
                  <img
                    src={decoration}
                    alt=""
                    className="discord-avatar-decoration"
                    onError={(event) => {
                      (event.target as HTMLImageElement).style.display = 'none';
                    }}
                  />
                )}
              </span>
            </span>
            <img
              src={status.icon}
              alt={status.label}
              title={status.label}
              className="discord-status-icon"
            />
          </span>

          <span
            className={`mb-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-semibold leading-none ${status.chip}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${status.dot}`}
              aria-hidden="true"
            />
            {status.label}
          </span>
        </div>

        <div className="mt-3 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3
              className="min-w-0 truncate text-xl font-bold leading-tight text-base-content"
              style={displayNameStyle(user.display_name_styles)}
            >
              {displayName}
            </h3>
            {hasClan && clan && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md glass-surface px-1.5 py-0.5 text-[11px] font-semibold leading-none text-base-content/80">
                <img
                  src={`https://cdn.discordapp.com/clan-badges/${clan.identity_guild_id}/${clan.badge}.png?size=16`}
                  alt=""
                  className="h-3 w-3 object-contain"
                  onError={(event) => {
                    (event.target as HTMLImageElement).style.display = 'none';
                  }}
                />
                {clan.tag}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-base-content/45">
            <span className="truncate font-mono">@{user.username}</span>
            {pronouns && (
              <>
                <span className="text-base-content/20" aria-hidden="true">
                  ·
                </span>
                <span className="min-w-0 truncate">{pronouns}</span>
              </>
            )}
          </div>

          <DiscordBadges userId={user.id} publicFlags={user.public_flags} />
        </div>

        {bio && (
          <section
            className="glass-surface mt-3 rounded-[12px] px-3 py-3"
            aria-label="About me"
          >
            <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-base-content/45">
              About me
            </h3>
            <DiscordMarkdown text={bio} className="social-discord-bio" />
          </section>
        )}

        {spotify && (
          <a
            href={`https://open.spotify.com/track/${spotify.track_id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="status-card-link glass-surface mt-3 flex items-center gap-2.5 rounded-[10px] p-2.5 text-inherit no-underline"
          >
            {spotify.album_art_url ? (
              <img
                src={spotify.album_art_url}
                alt=""
                className="h-10 w-10 shrink-0 rounded-md object-cover"
              />
            ) : (
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#1db954]/15 text-lg text-[#1ed760]"
                aria-hidden="true"
              >
                <FaSpotify />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#1ed760]">
                <FaSpotify className="h-3 w-3" aria-hidden="true" />
                Listening on Spotify
              </span>
              <span className="mt-0.5 block truncate text-xs font-semibold text-base-content">
                {spotify.song}
              </span>
              <span className="block truncate text-[11px] text-base-content/50">
                {spotify.artist}
              </span>
            </span>
          </a>
        )}

        {!spotify && activity && (
          <div className="glass-surface mt-3 flex items-center gap-2.5 rounded-[10px] px-3 py-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-tint text-base-content/55"
              aria-hidden="true"
            >
              <FaGamepad className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-base-content/45">
                {ACTIVITY_LABELS[activity.type] ?? 'Playing'}
              </div>
              <div className="truncate text-xs font-semibold text-base-content">
                {activity.name}
              </div>
              {activityDetail && (
                <div className="truncate text-[11px] text-base-content/50">
                  {activityDetail}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <DiscordActions
        profileUrl={profileUrl}
        username={username}
        copied={copied}
        onCopy={copyUsername}
      />
    </>
  );
};

export default DiscordProfile;
