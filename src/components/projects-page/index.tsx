import { formatDistance } from 'date-fns';
import {
  AiOutlineClockCircle,
  AiOutlineFork,
  AiOutlineGithub,
  AiOutlineStar,
} from 'react-icons/ai';
import { FaDiscord, FaExternalLinkAlt } from 'react-icons/fa';
import { GithubProject } from '../../interfaces/github-project';
import { useNikoStatus } from '../../hooks/useNikoStatus';
import { ga, getLanguageColor, skeleton } from '../../utils';

interface ProjectsPageProps {
  header: string;
  githubProjects: GithubProject[];
  loading: boolean;
  limit: number;
  googleAnalyticsId?: string;
  /** The owner's profile, used by the header link and the browse-all footer. */
  profileUrl?: string;
}

/**
 * Curated order for the portfolio. The projects with the most scope and
 * complexity are listed first — a flagship Discord bot, then the AI runtimes
 * and tooling — instead of relying on star counts, which say little about the
 * engineering behind a repository. Anything not listed falls back to stars.
 */
const FEATURED_ORDER = [
  'Niko',
  'Portfolio',
  'aeris',
  'Kairo',
  'RedTunnel',
  'Noxie',
];

const NIKO_REPO = 'https://github.com/developer51709/Niko';
const NIKO_WEBSITE = 'https://nikobot.cc';

/**
 * Shown if GitHub does not return the Niko repository (for example when the
 * manual list is reordered). The live card needs a repository link either way.
 */
const NIKO_FALLBACK: GithubProject = {
  name: 'Niko',
  html_url: NIKO_REPO,
  description:
    'An easy-to-use AI chatbot for Discord with moderation, economy, leveling, music, tickets and a modular cog system.',
  stargazers_count: '',
  forks_count: '',
  language: 'Python',
  topics: [
    'ai',
    'discord-bot',
    'discord-py',
    'economy-bot-discord',
    'self-hosted',
  ],
  homepage: NIKO_WEBSITE,
};

const rankOf = (name: string): number => {
  const index = FEATURED_ORDER.findIndex(
    (featured) => featured.toLowerCase() === name.toLowerCase(),
  );
  return index === -1 ? FEATURED_ORDER.length : index;
};

const orderProjects = (projects: GithubProject[]): GithubProject[] =>
  [...projects].sort((a, b) => {
    const byRank = rankOf(a.name) - rankOf(b.name);
    if (byRank !== 0) {
      return byRank;
    }
    return Number(b.stargazers_count) - Number(a.stargazers_count);
  });

const isNiko = (project: GithubProject): boolean =>
  project.name.toLowerCase() === 'niko';

const trackClick = (googleAnalyticsId: string | undefined, project: string) => {
  try {
    if (googleAnalyticsId) {
      ga.event('Click project', { project });
    }
  } catch (error) {
    console.error(error);
  }
};

const relativeTime = (iso?: string): string | null => {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return formatDistance(date, new Date(), { addSuffix: true });
};

const formatNumber = (value: number | null | undefined): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('en-US')
    : '—';

/** GitHub sends counts as strings; a missing value stays a dash, not zero. */
const formatProjectCount = (value: string | undefined): string => {
  const number = Number(value);
  return value && Number.isFinite(number)
    ? number.toLocaleString('en-US')
    : '—';
};

const formatUptime = (seconds: number | null | undefined): string => {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return '—';
  }
  const totalMinutes = Math.max(0, Math.floor(seconds / 60));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
};

/** Language + GitHub topics, rendered as restrained pill chips. */
const Tags = ({ project }: { project: GithubProject }) => {
  const topics = (project.topics ?? [])
    .filter(
      (topic) => topic.toLowerCase() !== (project.language ?? '').toLowerCase(),
    )
    .slice(0, 3);

  if (!project.language && topics.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {project.language && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-base-content/5 px-2 py-0.5 text-[11px] text-base-content/60">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: getLanguageColor(project.language) }}
            aria-hidden="true"
          />
          {project.language}
        </span>
      )}
      {topics.map((topic) => (
        <span
          key={topic}
          className="rounded-full bg-base-content/5 px-2 py-0.5 text-[11px] text-base-content/50"
        >
          {topic}
        </span>
      ))}
    </div>
  );
};

const Metric = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-xl bg-base-content/5 px-3 py-2.5">
    <dt className="text-[10px] font-medium uppercase tracking-wider text-base-content/40">
      {label}
    </dt>
    <dd className="mt-1 truncate text-lg font-semibold tabular-nums text-base-content">
      {value}
    </dd>
  </div>
);

/**
 * The flagship card is live: `/api/niko` reads the bot's own public status
 * endpoints through this site's server. When that API cannot be reached, the
 * same panel falls back to the repository numbers so the card never breaks or
 * shows a visitor-facing error.
 */
const NikoCard = ({
  project,
  googleAnalyticsId,
}: {
  project: GithubProject;
  googleAnalyticsId?: string;
}) => {
  const status = useNikoStatus();
  const checking = status === null;
  const live = status?.available === true;
  const liveStatus = live ? status : null;
  const online = liveStatus
    ? liveStatus.online !== false && liveStatus.ready !== false
    : null;
  const website = project.homepage || NIKO_WEBSITE;

  const metrics = liveStatus
    ? [
        { label: 'Servers', value: formatNumber(liveStatus.guilds) },
        { label: 'Members', value: formatNumber(liveStatus.users) },
        { label: 'Commands', value: formatNumber(liveStatus.commands) },
        { label: 'Uptime', value: formatUptime(liveStatus.uptimeSeconds) },
      ]
    : [
        {
          label: 'Stars',
          value: formatProjectCount(project.stargazers_count),
        },
        { label: 'Forks', value: formatProjectCount(project.forks_count) },
        { label: 'Language', value: project.language || '—' },
        {
          label: 'Updated',
          value: relativeTime(project.updated_at) ?? '—',
        },
      ];

  const session = [
    liveStatus?.version ? `v${liveStatus.version}` : null,
    liveStatus?.latencyMs != null
      ? `${Math.round(liveStatus.latencyMs)} ms`
      : null,
    liveStatus?.shards != null
      ? `${liveStatus.shards} ${liveStatus.shards === 1 ? 'shard' : 'shards'}`
      : null,
    liveStatus?.cogs != null ? `${liveStatus.cogs} cogs` : null,
  ].filter((value): value is string => value !== null);

  const statusColor = checking
    ? 'bg-base-content/30'
    : online
      ? 'bg-success'
      : 'bg-error';

  return (
    <article className="card overflow-hidden">
      <div className="card-body p-5 sm:p-6">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)] lg:gap-8">
          <div className="flex min-w-0 flex-col">
            <div className="flex items-start gap-4">
              <div className="relative h-14 w-14 shrink-0">
                <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-2xl bg-primary/10 text-primary ring-1 ring-white/10">
                  {liveStatus?.avatarUrl ? (
                    <img
                      src={liveStatus.avatarUrl}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <FaDiscord className="h-7 w-7" aria-hidden="true" />
                  )}
                </div>
                <span
                  className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-base-100 ${statusColor}`}
                  aria-hidden="true"
                />
              </div>

              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-base-content/40">
                  <FaDiscord className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Flagship · Discord bot
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                  <h2 className="text-2xl font-bold leading-tight text-base-content sm:text-3xl">
                    <a
                      href={project.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() =>
                        trackClick(googleAnalyticsId, project.name)
                      }
                      className="rounded-sm transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      Niko
                    </a>
                  </h2>
                  {checking ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-base-content/5 px-2 py-0.5 text-[11px] font-medium text-base-content/45">
                      <span className="h-1.5 w-1.5 rounded-full bg-base-content/30" />
                      Checking status
                    </span>
                  ) : (
                    liveStatus && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          online
                            ? 'bg-success/10 text-success'
                            : 'bg-error/10 text-error'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            online ? 'bg-success' : 'bg-error'
                          }`}
                        />
                        {online ? 'Online' : 'Offline'}
                      </span>
                    )
                  )}
                </div>
              </div>
            </div>

            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-base-content/65">
              {project.description ||
                'A multipurpose Discord bot with AI, moderation, economy, music and community features.'}
            </p>

            <div className="mt-3">
              <Tags project={project} />
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2 lg:mt-auto lg:pt-5">
              <a
                href={website}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackClick(googleAnalyticsId, project.name)}
                className="btn btn-primary btn-sm gap-2 rounded-full"
              >
                <FaExternalLinkAlt className="h-3 w-3" aria-hidden="true" />
                Visit nikobot.cc
              </a>
              <a
                href={project.html_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackClick(googleAnalyticsId, project.name)}
                className="btn btn-outline btn-sm gap-2 rounded-full"
              >
                <AiOutlineGithub className="h-3.5 w-3.5" aria-hidden="true" />
                Source
              </a>
            </div>
          </div>

          <div className="glass-surface flex h-full flex-col justify-between rounded-xl p-4">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-base-content/40">
                <span>{liveStatus ? 'Live status' : 'Repository'}</span>
                {liveStatus && (
                  <span className="flex items-center gap-1.5 normal-case tracking-normal text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    live
                  </span>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-2">
                {metrics.map((metric) => (
                  <Metric
                    key={metric.label}
                    label={metric.label}
                    value={metric.value}
                  />
                ))}
              </dl>
            </div>

            <div className="mt-3 border-t border-white/5 pt-3">
              {session.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-base-content/45">
                  {session.map((item) => (
                    <span key={item}>{item}</span>
                  ))}
                </div>
              ) : (
                <p className="flex items-center gap-1.5 text-[11px] text-base-content/35">
                  <AiOutlineClockCircle
                    className="h-3 w-3 shrink-0"
                    aria-hidden="true"
                  />
                  {checking
                    ? 'Connecting to nikobot.cc…'
                    : 'Live stats unavailable — showing GitHub data'}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
};

const ProjectCard = ({
  project,
  googleAnalyticsId,
}: {
  project: GithubProject;
  googleAnalyticsId?: string;
}) => {
  const updated = relativeTime(project.updated_at);
  const hasTags =
    Boolean(project.language) || (project.topics?.length ?? 0) > 0;

  return (
    <article className="card group h-full overflow-hidden transition duration-300 ease-out hover:-translate-y-0.5 hover:ring-1 hover:ring-primary/30">
      <a
        href={project.html_url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => trackClick(googleAnalyticsId, project.name)}
        className="flex h-full flex-col p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-base-content/5 text-base-content/45 transition-colors group-hover:text-primary">
              <AiOutlineGithub className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-base-content">
                {project.name}
              </h3>
              <p className="mt-0.5 truncate text-[11px] text-base-content/40">
                {project.language || 'Public repository'}
              </p>
            </div>
          </div>
          <FaExternalLinkAlt
            className="mt-1 h-3 w-3 shrink-0 text-base-content/25 transition-colors group-hover:text-primary"
            aria-hidden="true"
          />
        </div>

        <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-base-content/55">
          {project.description || 'No description provided.'}
        </p>

        {hasTags ? (
          <div className="mt-3 pb-4">
            <Tags project={project} />
          </div>
        ) : (
          // Keep the original gap before the divider for cards without tags.
          <div className="mt-3" aria-hidden="true" />
        )}

        <div className="mt-auto flex items-center gap-3 border-t border-white/5 pt-3 text-[11px] tabular-nums text-base-content/40">
          <span className="flex items-center gap-1" title="Stars">
            <AiOutlineStar className="h-3 w-3" aria-hidden="true" />
            {formatProjectCount(project.stargazers_count)}
          </span>
          <span className="flex items-center gap-1" title="Forks">
            <AiOutlineFork className="h-3 w-3" aria-hidden="true" />
            {formatProjectCount(project.forks_count)}
          </span>
          <span className="ml-auto truncate">
            {updated ? `Updated ${updated}` : 'Public repository'}
          </span>
        </div>
      </a>
    </article>
  );
};

/**
 * Loading placeholder that mirrors the real hierarchy — the wide live card and
 * a uniform project grid — so the page does not jump when repositories land.
 */
const ProjectsSkeleton = ({ limit }: { limit: number }) => {
  const cards = Math.max(Math.min(limit, 6), 3);

  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">Loading projects…</span>

      <div className="card" aria-hidden="true">
        <div className="card-body p-5 sm:p-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)] lg:gap-8">
            <div>
              <div className="flex items-start gap-4">
                {skeleton({
                  widthCls: 'w-14',
                  heightCls: 'h-14',
                  shape: 'rounded-2xl',
                })}
                <div className="flex-1 space-y-2">
                  {skeleton({ widthCls: 'w-32', heightCls: 'h-2.5' })}
                  {skeleton({ widthCls: 'w-28', heightCls: 'h-7' })}
                  {skeleton({ widthCls: 'w-40', heightCls: 'h-2.5' })}
                </div>
              </div>
              <div className="mt-4 space-y-2">
                {skeleton({ widthCls: 'w-full', heightCls: 'h-3' })}
                {skeleton({ widthCls: 'w-11/12', heightCls: 'h-3' })}
                {skeleton({ widthCls: 'w-2/3', heightCls: 'h-3' })}
              </div>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {skeleton({ widthCls: 'w-16', heightCls: 'h-5' })}
                {skeleton({ widthCls: 'w-20', heightCls: 'h-5' })}
                {skeleton({ widthCls: 'w-12', heightCls: 'h-5' })}
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                {skeleton({ widthCls: 'w-32', heightCls: 'h-8' })}
                {skeleton({ widthCls: 'w-24', heightCls: 'h-8' })}
              </div>
            </div>

            <div className="glass-surface rounded-xl p-4">
              <div className="mb-3">
                {skeleton({ widthCls: 'w-20', heightCls: 'h-2.5' })}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[0, 1, 2, 3].map((index) => (
                  <div
                    key={index}
                    className="rounded-xl bg-base-content/5 px-3 py-2.5"
                  >
                    {skeleton({ widthCls: 'w-12', heightCls: 'h-2' })}
                    <div className="mt-2">
                      {skeleton({ widthCls: 'w-16', heightCls: 'h-5' })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 border-t border-white/5 pt-3">
                {skeleton({ widthCls: 'w-32', heightCls: 'h-2.5' })}
              </div>
            </div>
          </div>
        </div>
      </div>

      <section aria-hidden="true">
        <div className="mb-3">
          {skeleton({ widthCls: 'w-28', heightCls: 'h-3' })}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: cards }).map((_, index) => (
            <div key={index} className="card p-5">
              <div className="flex items-center gap-3">
                {skeleton({
                  widthCls: 'w-9',
                  heightCls: 'h-9',
                  shape: 'rounded-lg',
                })}
                <div className="flex-1 space-y-1.5">
                  {skeleton({ widthCls: 'w-24', heightCls: 'h-3.5' })}
                  {skeleton({ widthCls: 'w-14', heightCls: 'h-2' })}
                </div>
              </div>
              <div className="mt-3 space-y-2">
                {skeleton({ widthCls: 'w-full', heightCls: 'h-3' })}
                {skeleton({ widthCls: 'w-10/12', heightCls: 'h-3' })}
                {skeleton({ widthCls: 'w-7/12', heightCls: 'h-3' })}
              </div>
              <div className="mt-4">
                {skeleton({ widthCls: 'w-16', heightCls: 'h-5' })}
              </div>
              <div className="mt-4 flex items-center gap-3 border-t border-white/5 pt-3">
                {skeleton({ widthCls: 'w-8', heightCls: 'h-2.5' })}
                {skeleton({ widthCls: 'w-8', heightCls: 'h-2.5' })}
                <div className="ml-auto">
                  {skeleton({ widthCls: 'w-24', heightCls: 'h-2.5' })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

const ProjectsPage = ({
  header,
  githubProjects,
  loading,
  limit,
  googleAnalyticsId,
  profileUrl,
}: ProjectsPageProps) => {
  const ordered = orderProjects(githubProjects);
  const nikoProject = ordered.find(isNiko) ?? NIKO_FALLBACK;
  const others = ordered.filter((project) => !isNiko(project));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Same header layout as the listening page: eyebrow, titled heading
          with its icon, then actions aligned to the baseline. */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="mb-2 text-xs uppercase tracking-[0.2em] text-base-content/40">
            Selected work
          </p>
          <h1 className="flex items-center gap-3 text-2xl font-bold text-base-content sm:text-3xl">
            <AiOutlineGithub aria-hidden="true" />
            {header}
          </h1>
          <p className="mt-2 max-w-xl text-sm text-base-content/50">
            Ordered by scope and complexity — the systems I&apos;ve spent the
            most time designing, building and maintaining.
          </p>
        </div>

        {profileUrl && (
          <div className="flex items-center gap-2">
            <a
              href={profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open GitHub profile"
              className="btn btn-sm btn-outline gap-2 rounded-full"
            >
              <AiOutlineGithub className="w-3.5 h-3.5" aria-hidden="true" />
              GitHub profile
            </a>
          </div>
        )}
      </header>

      {loading ? (
        <ProjectsSkeleton limit={limit} />
      ) : (
        <>
          <NikoCard
            project={nikoProject}
            googleAnalyticsId={googleAnalyticsId}
          />

          {others.length > 0 && (
            <section aria-labelledby="more-projects">
              <div className="mb-3 flex items-end justify-between gap-3">
                <h2
                  id="more-projects"
                  className="text-xs font-semibold uppercase tracking-wider text-base-content/60"
                >
                  More projects
                </h2>
                <span className="text-[11px] text-base-content/35">
                  {others.length}{' '}
                  {others.length === 1 ? 'repository' : 'repositories'}
                </span>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {others.map((project) => (
                  <ProjectCard
                    key={project.html_url}
                    project={project}
                    googleAnalyticsId={googleAnalyticsId}
                  />
                ))}
              </div>
            </section>
          )}

          {profileUrl && (
            <div className="flex justify-center pt-1">
              <a
                href={profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-xs text-base-content/45 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Browse all repositories
                <FaExternalLinkAlt className="h-2.5 w-2.5" aria-hidden="true" />
              </a>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default ProjectsPage;
