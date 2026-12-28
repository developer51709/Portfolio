import { useCallback, useEffect, useState } from 'react';
import axios, { AxiosError } from 'axios';
import { formatDistance } from 'date-fns';
import {
  CustomError,
  GENERIC_ERROR,
  INVALID_CONFIG_ERROR,
  INVALID_GITHUB_USERNAME_ERROR,
  NOT_FOUND_ERROR,
  setTooManyRequestError,
} from '../constants/errors';
import '../assets/index.css';
import { getSanitizedConfig, setupHotjar } from '../utils';
import { SanitizedConfig } from '../interfaces/sanitized-config';
import ErrorPage from './error-page';
import AvatarCard from './avatar-card';
import DiscordProfileCard from './discord-profile-card';
import { Profile } from '../interfaces/profile';
import DetailsCard from './details-card';
import { GithubProject } from '../interfaces/github-project';
import ProjectsPage from './projects-page';
import SponsorCard from './sponsor-card';
import SiteBackground from './site-background';
import PageLayout, { PageRoute, SponsorButton } from './page-layout';
import { routeHref, usePathRoute } from '../hooks/usePathRoute';
import { useGithubStats } from '../hooks/useGithubStats';
import { useLanyard } from '../hooks/useLanyard';
import { useDiscordProfile } from '../hooks/useDiscordProfile';
import GithubStatsCard from './github-stats-card';
import TechStack from './tech-stack';
import AboutCard from './about-card';
import EmailPage from './email-page';
import GitPage from './git-page';
import InvoicePage from './invoice-page';
import ListeningPage from './listening-page';
import ReviewsPage from './reviews-page';
import AdminPage from './admin-page';
import EvolutionPage from './evolution-page';
import LegalPage, { PRIVACY_DOC, TERMS_DOC } from './legal-page';
import OverlayPage from './overlay-page';
import BroadcastPage from './broadcast-page';
import ExtensionPanelPage from './extension-page';
import TwitchPage from './twitch-page';
import ContentStudioPage from './content-studio';
import ResumePage from './resume-page';

/**
 * Multi-page GitProfile shell. Routes:
 *   ''           -> Home (profile, Discord presence, GitHub stats, tech stack)
 *   projects     -> GitHub projects grid
 *   resume       -> Public resume, with a print-ready PDF download
 *   listening    -> stats.fm
 *   reviews      -> visitor reviews, with a Discord sign-in popup
 *   invoice/<id> -> A payment invoice, rendered without the site chrome
 *   sponsor      -> OxaPay donation popup, overlaid on the current page
 *   terms        -> Commission terms of service
 *   privacy      -> Commission privacy policy
 *   admin        -> Owner-only console (Discord sign-in required)
 *   twitch       -> Stream donations, also served at the root of a `twitch.` host
 *   stream       -> The studio: content tools and the live control room, also served at the root of a `stream.` host
 *   overlay/<kind> -> OBS browser sources: alerts, goal, subathon, chat, scene, starting and break screens
 *   extension/panel -> The Twitch panel extension, loaded in Twitch's iframe
 *   git          -> Commission git portal, also served at the root of a `git.` host
 *   evolve       -> Hidden design history page, not listed in the nav
 *   anything else -> The site's 404 error page
 */
const KNOWN_ROUTES: PageRoute[] = [
  '',
  'projects',
  'resume',
  'listening',
  'reviews',
  'sponsor',
  'terms',
  'privacy',
  'admin',
  'twitch',
  'stream',
  'email',
  'git',
  'evolve',
];

const GitProfile = ({ config }: { config: Config }) => {
  const [sanitizedConfig] = useState<SanitizedConfig | Record<string, never>>(
    getSanitizedConfig(config),
  );
  const [error, setError] = useState<CustomError | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [githubProjects, setGithubProjects] = useState<GithubProject[]>([]);
  const [rawRoute, navigate] = usePathRoute();
  // A `twitch.` subdomain serves the donation page at its root, a `stream.`
  // subdomain the studio, an `email.` subdomain the mail app, and a `git.`
  // subdomain the commission git portal, so each needs no path. Everything else
  // keeps its own route.
  const host = typeof window === 'undefined' ? '' : window.location.hostname;
  const twitchHost = host.startsWith('twitch.');
  const streamHost = host.startsWith('stream.');
  const emailHost = host.startsWith('email.');
  const gitHost = host.startsWith('git.');
  const rootRoute = streamHost
    ? 'stream'
    : twitchHost
      ? 'twitch'
      : emailHost
        ? 'email'
        : gitHost
          ? 'git'
          : '';
  const route = rawRoute === '' && rootRoute ? rootRoute : rawRoute;
  const [sponsorOpenState, setSponsorOpenState] = useState<boolean>(false);
  const {
    data: statsData,
    loading: statsLoading,
    error: statsError,
    refetch: refetchStats,
  } = useGithubStats(sanitizedConfig.github.username);

  // Keep the Discord presence socket and profile banner alive in the shell, so
  // returning from another page shows the loaded card without a new skeleton.
  const discordUserId =
    sanitizedConfig.home.profile === 'discord' &&
    sanitizedConfig.lanyard.display
      ? sanitizedConfig.lanyard.userId
      : undefined;
  const { presence: discordPresence, loading: discordPresenceLoading } =
    useLanyard(discordUserId);
  const discordProfileMeta = useDiscordProfile(discordUserId);

  const getGithubProjects = useCallback(
    async (publicRepoCount: number): Promise<GithubProject[]> => {
      if (sanitizedConfig.projects.github.mode === 'automatic') {
        if (publicRepoCount === 0) {
          return [];
        }

        const excludeRepo =
          sanitizedConfig.projects.github.automatic.exclude.projects
            .map((project) => `+-repo:${project}`)
            .join('');

        const query = `user:${sanitizedConfig.github.username}+fork:${!sanitizedConfig.projects.github.automatic.exclude.forks}${excludeRepo}`;
        const url = `https://api.github.com/search/repositories?q=${query}&sort=${sanitizedConfig.projects.github.automatic.sortBy}&per_page=${sanitizedConfig.projects.github.automatic.limit}&type=Repositories`;

        const repoResponse = await axios.get(url, {
          headers: { 'Content-Type': 'application/vnd.github.v3+json' },
        });
        const repoData = repoResponse.data;

        return repoData.items;
      } else {
        if (sanitizedConfig.projects.github.manual.projects.length === 0) {
          return [];
        }
        const repos = sanitizedConfig.projects.github.manual.projects
          .map((project) => `+repo:${project}`)
          .join('');

        const url = `https://api.github.com/search/repositories?q=${repos}+fork:true&type=Repositories`;

        const repoResponse = await axios.get(url, {
          headers: { 'Content-Type': 'application/vnd.github.v3+json' },
        });
        const repoData = repoResponse.data;

        return repoData.items;
      }
    },
    [
      sanitizedConfig.github.username,
      sanitizedConfig.projects.github.mode,
      sanitizedConfig.projects.github.manual.projects,
      sanitizedConfig.projects.github.automatic.sortBy,
      sanitizedConfig.projects.github.automatic.limit,
      sanitizedConfig.projects.github.automatic.exclude.forks,
      sanitizedConfig.projects.github.automatic.exclude.projects,
    ],
  );

  const loadData = useCallback(async () => {
    try {
      setLoading(true);

      const response = await axios.get(
        `https://api.github.com/users/${sanitizedConfig.github.username}`,
      );
      const data = response.data;

      setProfile({
        avatar: data.avatar_url,
        name: data.name || ' ',
        bio: data.bio || '',
        location: data.location || '',
        company: data.company || '',
      });

      if (!sanitizedConfig.projects.github.display) {
        return;
      }

      setGithubProjects(await getGithubProjects(data.public_repos));
    } catch (error) {
      handleError(error as AxiosError | Error);
    } finally {
      setLoading(false);
    }
  }, [
    sanitizedConfig.github.username,
    sanitizedConfig.projects.github.display,
    getGithubProjects,
  ]);

  useEffect(() => {
    if (Object.keys(sanitizedConfig).length === 0) {
      setError(INVALID_CONFIG_ERROR);
    } else {
      setError(null);
      setupHotjar(sanitizedConfig.hotjar);
      loadData();
    }
  }, [sanitizedConfig, loadData]);

  const handleError = (error: AxiosError | Error): void => {
    console.error('Error:', error);

    if (error instanceof AxiosError) {
      try {
        const reset = formatDistance(
          new Date(error.response?.headers?.['x-ratelimit-reset'] * 1000),
          new Date(),
          { addSuffix: true },
        );

        if (typeof error.response?.status === 'number') {
          switch (error.response.status) {
            case 403:
              setError(setTooManyRequestError(reset));
              break;
            case 404:
              setError(INVALID_GITHUB_USERNAME_ERROR);
              break;
            default:
              setError(GENERIC_ERROR);
              break;
          }
        } else {
          setError(GENERIC_ERROR);
        }
      } catch {
        setError(GENERIC_ERROR);
      }
    } else {
      setError(GENERIC_ERROR);
    }
  };

  // Invoices are standalone: no nav, background or sponsor button, so the page
  // reads as a bill rather than a portfolio page. The invoice subdomain redirects
  // its short links here.
  const invoiceId = route.startsWith('invoice/')
    ? route.slice('invoice/'.length)
    : '';

  // Unknown paths (e.g. old /articles links) get the site's 404 page, which
  // reuses the error screen and offers a way back home.
  const known = KNOWN_ROUTES.includes(route as PageRoute);
  const validRoute: PageRoute = known ? (route as PageRoute) : '';
  const shownError: CustomError | null = known ? error : NOT_FOUND_ERROR;

  // The popup is UI state, not a route: opening it must not disturb the page
  // behind it (no unmount, no scroll reset). /sponsor is still honoured as a
  // deep link, rendered over the home page.
  const pageRoute: PageRoute = validRoute === 'sponsor' ? '' : validRoute;
  const sponsorOpen = sponsorOpenState || validRoute === 'sponsor';

  const closeSponsor = () => {
    setSponsorOpenState(false);
    if (validRoute === 'sponsor') {
      navigate('');
    }
  };

  // Navigating away (browser Back/Forward, a nav click) dismisses the popup.
  useEffect(() => {
    if (!sponsorOpen) {
      return;
    }

    const dismiss = () => setSponsorOpenState(false);
    window.addEventListener('popstate', dismiss);
    return () => window.removeEventListener('popstate', dismiss);
  }, [sponsorOpen]);

  // The Twitch panel extension: Twitch loads it in an iframe below the
  // stream, so it fills the frame and shows no site chrome.
  if (route === 'extension/panel') return <ExtensionPanelPage />;

  // The server-side broadcast page: the headless browser on the VM loads it
  // with a one-time token, so it fills the frame and shows no site chrome.
  if (route === 'broadcast') return <BroadcastPage />;

  // Overlays are OBS browser sources: no site chrome, no background, and no
  // mouse. An unknown overlay name falls through to the 404 page.
  const overlayKind = route.startsWith('overlay/')
    ? route.slice('overlay/'.length)
    : '';
  if (
    overlayKind === 'alerts' ||
    overlayKind === 'goal' ||
    overlayKind === 'subathon' ||
    overlayKind === 'chat' ||
    overlayKind === 'starting' ||
    overlayKind === 'brb' ||
    overlayKind === 'scene'
  ) {
    return <OverlayPage kind={overlayKind} />;
  }

  if (invoiceId) return <InvoicePage invoiceId={invoiceId} />;
  // The mail page is its own full-window app: no portfolio nav or footer.
  if (pageRoute === 'email') return <EmailPage />;
  // The commission git portal is also a full-window app. On the git subdomain
  // the whole path is the portal route (`/owner/repo/releases`); on other
  // hosts it lives under `/git/...`.
  const gitPortalRoute = gitHost
    ? rawRoute
    : rawRoute === 'git'
      ? ''
      : rawRoute.startsWith('git/')
        ? rawRoute.slice('git/'.length)
        : null;
  if (gitPortalRoute !== null) {
    return (
      <GitPage
        route={gitPortalRoute}
        onNavigate={(next) =>
          navigate(gitHost ? next : next ? `git/${next}` : 'git')
        }
      />
    );
  }
  // The design history fills the window and keeps the site chrome out of it.
  if (pageRoute === 'evolve') return <EvolutionPage />;

  // On the stream subdomain the studio is the whole site: no portfolio nav,
  // no footer, just the content tools and the live control room.
  if (streamHost && pageRoute === 'stream') {
    return (
      <div className="fade-in min-h-dvh px-4 pb-10 pt-6 lg:px-10 lg:pt-10">
        <SiteBackground />
        <div className="relative z-10">
          <ContentStudioPage />
        </div>
      </div>
    );
  }

  return (
    <div className="fade-in min-h-dvh">
      <SiteBackground />
      {shownError ? (
        <ErrorPage
          status={shownError.status}
          title={shownError.title}
          subTitle={shownError.subTitle}
        />
      ) : (
        <>
          {!['terms', 'privacy', 'resume', 'admin', 'stream'].includes(
            pageRoute,
          ) && (
            <SponsorButton
              onClick={() => setSponsorOpenState(true)}
              hidden={sponsorOpen}
            />
          )}

          <PageLayout route={pageRoute}>
            {pageRoute === '' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="col-span-1 grid grid-cols-1 gap-6 content-start">
                  {sanitizedConfig.home.profile === 'github' ? (
                    <AvatarCard
                      profile={profile}
                      loading={loading}
                      avatarRing={sanitizedConfig.themeConfig.displayAvatarRing}
                      resumeFileUrl={sanitizedConfig.resume.fileUrl}
                    />
                  ) : (
                    <DiscordProfileCard
                      profile={profile}
                      loading={loading}
                      avatarRing={sanitizedConfig.themeConfig.displayAvatarRing}
                      resumeFileUrl={sanitizedConfig.resume.fileUrl}
                      lanyard={sanitizedConfig.lanyard}
                      presence={discordPresence}
                      presenceLoading={discordPresenceLoading}
                      meta={discordProfileMeta}
                    />
                  )}
                  <DetailsCard
                    profile={profile}
                    loading={loading}
                    github={sanitizedConfig.github}
                    social={sanitizedConfig.social}
                    topProfile={sanitizedConfig.home.profile}
                    discordUserId={sanitizedConfig.lanyard.userId}
                  />
                </div>
                <div className="lg:col-span-2 grid grid-cols-1 gap-6 content-start">
                  <AboutCard />
                  <GithubStatsCard
                    stats={statsData?.stats ?? null}
                    techStack={statsData?.techStack ?? null}
                    loading={statsLoading}
                    error={statsError}
                    username={sanitizedConfig.github.username}
                    onRetry={refetchStats}
                  />
                  <TechStack
                    techStack={statsData?.techStack ?? null}
                    loading={statsLoading}
                  />
                </div>
              </div>
            )}

            {pageRoute === 'projects' && (
              <div className="grid grid-cols-1 gap-6">
                {sanitizedConfig.projects.github.display && (
                  <ProjectsPage
                    header={sanitizedConfig.projects.github.header}
                    limit={sanitizedConfig.projects.github.automatic.limit}
                    githubProjects={githubProjects}
                    loading={loading}
                    googleAnalyticsId={sanitizedConfig.googleAnalytics.id}
                    profileUrl={`https://github.com/${sanitizedConfig.github.username}`}
                  />
                )}
              </div>
            )}

            {pageRoute === 'resume' && (
              <ResumePage
                downloadUrl={
                  sanitizedConfig.resume.fileUrl || routeHref('resume.pdf')
                }
              />
            )}

            {pageRoute === 'listening' && (
              <ListeningPage
                profileUrl={
                  sanitizedConfig.social.spotify
                    ? `https://open.spotify.com/user/${sanitizedConfig.social.spotify}`
                    : undefined
                }
              />
            )}

            {pageRoute === 'reviews' && <ReviewsPage />}

            {pageRoute === 'terms' && (
              <LegalPage document={TERMS_DOC} onBack={() => navigate('')} />
            )}

            {pageRoute === 'privacy' && (
              <LegalPage document={PRIVACY_DOC} onBack={() => navigate('')} />
            )}

            {pageRoute === 'admin' && <AdminPage />}

            {pageRoute === 'twitch' && <TwitchPage />}

            {pageRoute === 'stream' && <ContentStudioPage />}
          </PageLayout>

          {/* The popup overlays whatever page is mounted, which keeps it — and
              its scroll position — exactly as it was when the popup closes. */}
          {sponsorOpen && <SponsorCard onClose={closeSponsor} />}
        </>
      )}
    </div>
  );
};

export default GitProfile;
