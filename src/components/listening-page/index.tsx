import { useEffect, useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import {
  FaChartLine,
  FaHeadphones,
  FaMusic,
  FaPlay,
  FaSpotify,
} from 'react-icons/fa';
import {
  ListeningArtist,
  ListeningPlay,
  ListeningTrack,
  NowPlaying,
  ListeningSource,
} from '../../interfaces/listening';
import { useListening } from '../../hooks/useListening';

const RECENT_LIMIT = 20;

/**
 * Per-source wording. The data shape is shared, so the only thing that differs
 * is how the page introduces itself and what the "Profile" button opens.
 */
const BRANDS: Record<
  ListeningSource,
  { name: string; blurb: string; icon: typeof FaSpotify; empty: string }
> = {
  spotify: {
    name: 'Spotify',
    blurb: 'Recent tracks, live now-playing and the numbers behind them.',
    icon: FaSpotify,
    empty: 'Spotify has no recent plays to show.',
  },
  listenbrainz: {
    name: 'ListenBrainz',
    blurb: 'Recent listens, what’s playing now and the numbers behind them.',
    icon: FaHeadphones,
    empty: 'Nothing listened to yet.',
  },
  statsfm: {
    name: 'stats.fm',
    blurb: 'Recent streams, what’s playing now and the numbers behind them.',
    icon: FaChartLine,
    empty: 'Nothing streamed yet.',
  },
};

const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

/** Listening time reads better as hours once there is more than one. */
const listeningTime = (minutes: number): { value: string; unit: string } => {
  if (minutes >= 60) return { value: (minutes / 60).toFixed(1), unit: 'hours' };
  return { value: String(Math.round(minutes)), unit: 'minutes' };
};

const ago = (iso: string): string => {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  return formatDistanceToNow(at, { addSuffix: true });
};

const Skeleton = ({ className = '' }: { className?: string }) => (
  <div className={`animate-pulse rounded-lg bg-base-content/10 ${className}`} />
);

const Artwork = ({
  src,
  alt,
  size,
}: {
  src: string | null;
  alt: string;
  size: string;
}) => (
  <div
    className={`${size} flex-shrink-0 rounded-lg overflow-hidden bg-base-content/10 flex items-center justify-center`}
  >
    {src ? (
      <img src={src} alt={alt} className="w-full h-full object-cover" />
    ) : (
      <FaMusic className="text-base-content/30 w-5 h-5" />
    )}
  </div>
);

const TrackLine = ({
  track,
  meta,
}: {
  track: ListeningTrack;
  meta: string;
}) => {
  const body = (
    <>
      <Artwork
        src={track.albumArt}
        alt={track.album || track.title}
        size="w-10 h-10"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-base-content truncate" title={track.title}>
          {track.title}
        </p>
        <p className="text-xs text-base-content/50 truncate">
          {track.artists.join(', ')}
        </p>
      </div>
      <span className="text-xs text-base-content/40 tabular-nums flex-shrink-0">
        {meta}
      </span>
    </>
  );

  return track.url ? (
    <a
      href={track.url}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-3 rounded-xl px-2 py-2 -mx-2 hover:bg-base-content/5 transition-colors"
    >
      {body}
    </a>
  ) : (
    <div className="flex items-center gap-3 px-2 py-2 -mx-2">{body}</div>
  );
};

const NowPlayingCard = ({
  track,
  source,
}: {
  track: NowPlaying;
  source: ListeningSource;
}) => {
  const Brand = BRANDS[source];
  // The server snapshot carries progress at fetch time; count forward locally
  // so the elapsed time and bar move between polls.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!track.isPlaying) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [track.isPlaying]);

  const elapsed = track.isPlaying
    ? Math.min(
        track.durationMs,
        track.progressMs + (now - Date.parse(track.fetchedAt)),
      )
    : track.progressMs;
  const percent =
    track.durationMs > 0
      ? Math.min(100, Math.max(0, (elapsed / track.durationMs) * 100))
      : 0;

  const title = (
    <>
      <h2 className="text-lg font-semibold text-base-content truncate">
        {track.title}
      </h2>
      <p className="text-sm text-base-content/60 truncate">
        {track.artists.join(', ')}
      </p>
      {track.album && (
        <p className="text-xs text-base-content/40 truncate mt-0.5">
          {track.album}
        </p>
      )}
    </>
  );

  return (
    <div className="card card-body shadow-xl p-5 sm:p-6">
      <div className="flex items-center gap-2 mb-4 text-xs uppercase tracking-widest text-base-content/40">
        <Brand.icon className="text-success w-4 h-4" />
        {track.isPlaying ? 'Playing now' : 'Paused'}
        {track.isPlaying && (
          <span className="ml-auto flex items-center gap-1.5 text-success normal-case tracking-normal">
            <span className="w-1.5 h-1.5 rounded-full bg-success animate-pulse" />
            live
          </span>
        )}
      </div>

      <div className="flex items-center gap-4">
        <Artwork
          src={track.albumArt}
          alt={track.album || track.title}
          size="w-20 h-20 sm:w-24 sm:h-24"
        />
        <div className="min-w-0 flex-1">
          {track.url ? (
            <a href={track.url} target="_blank" rel="noreferrer">
              {title}
            </a>
          ) : (
            title
          )}

          {/* A source with no durations (ListenBrainz) gets no bar rather than
              a lie; Spotify and stats.fm report a real position. */}
          {track.durationMs > 0 && (
            <>
              <div className="progress mt-3 w-full">
                <div
                  className="h-full rounded-full bg-success transition-[width] duration-1000 ease-linear"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="spotify-clock mt-1.5 flex justify-between text-[11px] text-base-content/40">
                <span>{clock(elapsed)}</span>
                <span>{clock(track.durationMs)}</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const LastPlayedCard = ({ play }: { play: ListeningPlay }) => (
  <div className="card card-body shadow-xl p-5 sm:p-6">
    <div className="flex items-center gap-2 mb-4 text-xs uppercase tracking-widest text-base-content/40">
      <FaPlay className="w-3 h-3" />
      Last played
      <span className="ml-auto normal-case tracking-normal">
        {ago(play.playedAt)}
      </span>
    </div>
    <div className="flex items-center gap-4">
      <Artwork
        src={play.albumArt}
        alt={play.album || play.title}
        size="w-16 h-16"
      />
      <div className="min-w-0">
        <p className="text-base font-semibold text-base-content truncate">
          {play.title}
        </p>
        <p className="text-sm text-base-content/60 truncate">
          {play.artists.join(', ')}
        </p>
      </div>
    </div>
  </div>
);

const StatTile = ({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit: string;
}) => (
  <div className="card card-body shadow-xl p-4 sm:p-5">
    <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-2">
      {label}
    </p>
    <p className="text-2xl font-bold text-base-content leading-none">{value}</p>
    <p className="text-xs text-base-content/50 mt-1">{unit}</p>
  </div>
);

const ArtistRow = ({
  artist,
  max,
}: {
  artist: ListeningArtist;
  max: number;
}) => (
  <div className="flex items-center gap-3">
    <Artwork src={artist.albumArt} alt={artist.name} size="w-8 h-8" />
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm text-base-content truncate">{artist.name}</p>
        <span className="text-xs text-base-content/40 flex-shrink-0">
          {artist.plays} {artist.plays === 1 ? 'play' : 'plays'}
        </span>
      </div>
      <div className="progress mt-1.5 h-1.5 w-full">
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${max > 0 ? (artist.plays / max) * 100 : 0}%` }}
        />
      </div>
    </div>
  </div>
);

const ListeningPage = ({ profileUrl }: { profileUrl?: string }) => {
  const { data, loading, error, source, refresh } = useListening();
  const brand = BRANDS[data?.source ?? source ?? 'spotify'];
  // ListenBrainz often has no durations, so only show listening time when the
  // source actually provided some rather than printing a permanent zero.
  const durationKnown = (data?.stats?.minutes ?? 0) > 0;
  const profile = data?.profileUrl ?? profileUrl;

  const stats = data?.stats ?? null;
  const recent = useMemo(
    () => (data?.history ?? []).slice(0, RECENT_LIMIT),
    [data?.history],
  );
  const artistMax = stats?.topArtists[0]?.plays ?? 0;
  const time = listeningTime(stats?.minutes ?? 0);

  return (
    <div className="max-w-5xl mx-auto">
      <header className="mb-8 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-base-content/40 mb-2">
            {brand.name}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-base-content flex items-center gap-3">
            <brand.icon className="text-success" />
            Listening
          </h1>
          <p className="text-sm text-base-content/50 mt-2">{brand.blurb}</p>
        </div>
        <div className="flex items-center gap-2">
          {profile && (
            <a
              href={profile}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm btn-outline gap-2 rounded-full"
            >
              <FaSpotify className="w-3.5 h-3.5" /> Profile
            </a>
          )}
          <button
            type="button"
            onClick={refresh}
            className="btn btn-sm btn-ghost rounded-full text-base-content/60"
          >
            Refresh
          </button>
        </div>
      </header>

      {loading && !data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-1">
            <div className="card card-body shadow-xl p-6">
              <Skeleton className="h-24 w-full" />
            </div>
          </div>
          <div className="lg:col-span-2 grid grid-cols-2 gap-4">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </div>
      )}

      {error && (
        <div className="card card-body shadow-xl p-6">
          <p className="text-sm text-error">{error}</p>
          <button
            type="button"
            onClick={refresh}
            className="btn btn-sm btn-outline rounded-full mt-4 self-start"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && data && !data.connected && (
        <div className="card card-body shadow-xl p-6">
          <div className="flex items-center gap-2 text-base-content mb-2">
            <brand.icon className="text-success" />
            <h2 className="font-semibold">Listening is offline</h2>
          </div>
          <p className="text-sm text-base-content/60 leading-relaxed">
            {data.error ??
              'Listening isn’t available right now. Check back soon.'}
          </p>
          <button
            type="button"
            onClick={refresh}
            className="btn btn-sm btn-outline rounded-full mt-4 self-start"
          >
            Check again
          </button>
        </div>
      )}

      {!loading && !error && data?.connected && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-1 space-y-6">
              {data.nowPlaying ? (
                <NowPlayingCard track={data.nowPlaying} source={data.source} />
              ) : data.lastPlayed ? (
                <LastPlayedCard play={data.lastPlayed} />
              ) : (
                <div className="card card-body shadow-xl p-6">
                  <p className="text-sm text-base-content/60">
                    Nothing playing, and no recent plays yet.
                  </p>
                </div>
              )}

              <div className="card card-body shadow-xl p-5">
                <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-3">
                  Last 24 hours
                </p>
                <p className="text-2xl font-bold text-base-content">
                  {data.stats?.last24h.plays ?? 0}{' '}
                  <span className="text-sm font-normal text-base-content/50">
                    plays
                  </span>
                </p>
                {durationKnown && (
                  <p className="text-xs text-base-content/50 mt-1">
                    {listeningTime(data.stats?.last24h.minutes ?? 0).value}{' '}
                    {listeningTime(data.stats?.last24h.minutes ?? 0).unit} of
                    music
                  </p>
                )}
              </div>
            </div>

            <div className="lg:col-span-2 grid grid-cols-2 gap-4 content-start">
              {durationKnown && (
                <StatTile
                  label="Listened"
                  value={time.value}
                  unit={time.unit}
                />
              )}
              <StatTile
                label="Plays"
                value={String(stats?.plays ?? 0)}
                unit={`over ${stats?.windowHours ?? 0} hours`}
              />
              <StatTile
                label="Artists"
                value={String(stats?.uniqueArtists ?? 0)}
                unit="unique"
              />
              <StatTile
                label="Tracks"
                value={String(stats?.uniqueTracks ?? 0)}
                unit="unique"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="card card-body shadow-xl p-5 sm:p-6">
              <h2 className="text-sm font-semibold text-base-content mb-4">
                Top artists
              </h2>
              <div className="space-y-3">
                {stats?.topArtists.length ? (
                  stats.topArtists.map((artist) => (
                    <ArtistRow
                      key={artist.name}
                      artist={artist}
                      max={artistMax}
                    />
                  ))
                ) : (
                  <p className="text-xs text-base-content/40">No plays yet.</p>
                )}
              </div>
            </section>

            <section className="card card-body shadow-xl p-5 sm:p-6">
              <h2 className="text-sm font-semibold text-base-content mb-4">
                Top tracks
              </h2>
              <div className="space-y-1">
                {stats?.topTracks.length ? (
                  stats.topTracks.map((track, index) => (
                    <TrackLine
                      key={`${track.id ?? track.title}-${index}`}
                      track={track}
                      meta={`${track.plays}×`}
                    />
                  ))
                ) : (
                  <p className="text-xs text-base-content/40">No plays yet.</p>
                )}
              </div>
            </section>
          </div>

          <section className="card card-body shadow-xl p-5 sm:p-6">
            <div className="flex items-baseline justify-between mb-4">
              <h2 className="text-sm font-semibold text-base-content">
                Recently played
              </h2>
              <span className="text-xs text-base-content/40">newest first</span>
            </div>
            <div className="max-h-[420px] overflow-y-auto pr-1 space-y-1">
              {recent.length ? (
                recent.map((play, index) => (
                  <TrackLine
                    key={`${play.playedAt}-${play.id ?? index}`}
                    track={play}
                    meta={ago(play.playedAt)}
                  />
                ))
              ) : (
                <p className="text-xs text-base-content/40">{brand.empty}</p>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default ListeningPage;
