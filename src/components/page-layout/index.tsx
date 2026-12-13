import { ReactNode } from 'react';
import { AiOutlineGithub, AiOutlineHome } from 'react-icons/ai';
import { FaHeart, FaMusic, FaStar } from 'react-icons/fa';
import { routeHref } from '../../hooks/usePathRoute';

export type PageRoute =
  | ''
  | 'projects'
  | 'listening'
  | 'reviews'
  | 'sponsor'
  | 'terms'
  | 'privacy'
  | 'admin'
  /** Hidden page: not in NAV_ITEMS, reached only by its URL. */
  | 'evolve';

export const NAV_ITEMS: { label: string; route: PageRoute; icon: ReactNode }[] =
  [
    { label: 'Home', route: '', icon: <AiOutlineHome className="w-4 h-4" /> },
    {
      label: 'Projects',
      route: 'projects',
      icon: <AiOutlineGithub className="w-4 h-4" />,
    },
    {
      label: 'Listening',
      route: 'listening',
      icon: <FaMusic className="w-4 h-4" />,
    },
    {
      label: 'Reviews',
      route: 'reviews',
      icon: <FaStar className="w-4 h-4" />,
    },
  ];

interface PageLayoutProps {
  route: PageRoute;
  children: ReactNode;
}

const PageLayout = ({ route, children }: PageLayoutProps) => (
  <>
    <nav className="sticky top-0 z-40 flex justify-center px-4 pt-4">
      <div className="glass-btn rounded-full shadow-lg flex items-center gap-1 p-1.5">
        {NAV_ITEMS.map((item) => (
          // A real href keeps the nav shareable and middle-clickable; the
          // router intercepts a plain left click through `data-route`.
          <a
            key={item.route}
            href={routeHref(item.route)}
            data-route={item.route}
            aria-current={route === item.route ? 'page' : undefined}
            className={`btn btn-sm btn-ghost gap-2 rounded-full normal-case ${
              route === item.route
                ? 'bg-primary text-primary-content hover:bg-primary'
                : 'text-base-content/70 hover:text-base-content'
            }`}
          >
            {item.icon}
            <span className="hidden sm:inline">{item.label}</span>
          </a>
        ))}
      </div>
    </nav>
    <div className="relative z-10 min-h-[calc(100vh-72px)] p-4 lg:p-10">
      {children}
    </div>
    <footer className="relative z-10 text-center pb-10 text-base-content/40 text-xs">
      <div className="flex items-center justify-center gap-4 mb-2">
        <a
          href={routeHref('terms')}
          data-route="terms"
          className="link link-hover"
        >
          Terms of Service
        </a>
        <span className="text-base-content/20">·</span>
        <a
          href={routeHref('privacy')}
          data-route="privacy"
          className="link link-hover"
        >
          Privacy Policy
        </a>
      </div>
      Built with React, Tailwind & Three.js
    </footer>
  </>
);

export const SponsorButton = ({
  onClick,
  hidden = false,
}: {
  onClick: () => void;
  hidden?: boolean;
}) => (
  <button
    onClick={onClick}
    data-sponsor-trigger
    aria-hidden={hidden || undefined}
    tabIndex={hidden ? -1 : undefined}
    className={`btn btn-primary glass-btn fixed bottom-6 right-6 z-50 shadow-lg gap-2 rounded-full px-5 transition-opacity duration-300 ${
      hidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
    }`}
    aria-label="Sponsor this project"
  >
    <FaHeart className="w-4 h-4" />
    Sponsor
  </button>
);

export default PageLayout;
