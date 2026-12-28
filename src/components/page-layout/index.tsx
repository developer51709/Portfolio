import { ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AiOutlineGithub, AiOutlineHome } from 'react-icons/ai';
import { FaFileAlt, FaHeart, FaMusic, FaStar } from 'react-icons/fa';
import { routeHref } from '../../hooks/usePathRoute';
import {
  fadeUp,
  press,
  snapSpring,
  spring,
  softSpring,
} from '../../utils/motion';

export type PageRoute =
  | ''
  | 'projects'
  | 'resume'
  | 'listening'
  | 'reviews'
  | 'sponsor'
  | 'terms'
  | 'privacy'
  | 'admin'
  /** Stream donations; also the root of a `twitch.` host. */
  | 'twitch'
  /** The browser studio; also the root of a `stream.` host. */
  | 'stream'
  /** The private mail app; also the root of an `email.` host. */
  | 'email'
  /** The commission git portal; also the root of a `git.` host. */
  | 'git'
  /** Hidden page: not in NAV_ITEMS, reached only by its URL. */
  | 'evolve';

export const NAV_ITEMS: { label: string; route: PageRoute; icon: ReactNode }[] =
  [
    { label: 'Home', route: '', icon: <AiOutlineHome className="h-4 w-4" /> },
    {
      label: 'Projects',
      route: 'projects',
      icon: <AiOutlineGithub className="h-4 w-4" />,
    },
    {
      label: 'Resume',
      route: 'resume',
      icon: <FaFileAlt className="h-3.5 w-3.5" />,
    },
    {
      label: 'Listening',
      route: 'listening',
      icon: <FaMusic className="h-4 w-4" />,
    },
    {
      label: 'Reviews',
      route: 'reviews',
      icon: <FaStar className="h-4 w-4" />,
    },
  ];

interface PageLayoutProps {
  route: PageRoute;
  children: ReactNode;
}

/**
 * The app shell: a floating nav pill, the page body and a quiet footer.
 *
 * The nav pill slides between items instead of snapping, and each page rises
 * in as the route changes. Both motions come from `utils/motion`.
 */
const PageLayout = ({ route, children }: PageLayoutProps) => {
  const reduce = useReducedMotion();

  return (
    <>
      {/* Only the pill takes clicks; the transparent sticky bar around it must
          let clicks reach content that scrolls underneath. */}
      <nav className="pointer-events-none sticky top-0 z-40 flex justify-center px-4 pt-4">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full  bg-base-200 p-1.5">
          {NAV_ITEMS.map((item) => {
            const active = route === item.route;
            return (
              // A real href keeps the nav shareable and middle-clickable; the
              // router intercepts a plain left click through `data-route`.
              <motion.a
                key={item.route}
                href={routeHref(item.route)}
                data-route={item.route}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                whileTap={reduce ? undefined : press}
                transition={snapSpring}
                className={`relative flex h-9 items-center gap-2 rounded-full px-3 text-sm font-medium transition-colors duration-200 ${
                  active
                    ? 'text-primary-content'
                    : 'text-base-content/55 hover:text-base-content'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-pill"
                    className="absolute inset-0 rounded-full bg-primary"
                    transition={reduce ? { duration: 0 } : softSpring}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2">
                  {item.icon}
                  <span className="hidden sm:inline">{item.label}</span>
                </span>
              </motion.a>
            );
          })}
        </div>
      </nav>

      {/* `dvh`, not `vh`: on a phone the address and nav bars hide as you
          scroll, and `vh` keeps the old, taller height until a reload, which
          leaves a dead band at the bottom of the page. */}
      <motion.main
        key={route}
        variants={fadeUp}
        initial={reduce ? false : 'hidden'}
        animate="show"
        className="relative z-10 min-h-[calc(100dvh-72px)] px-4 pb-4 pt-6 lg:px-10 lg:pt-10"
      >
        {children}
      </motion.main>

      <footer className="relative pb-10 text-center text-[11px] text-base-content/35">
        <div className="mb-2 flex items-center justify-center gap-3">
          <a
            href={routeHref('terms')}
            data-route="terms"
            className="transition-colors hover:text-base-content/70"
          >
            Terms of Service
          </a>
          <span className="text-base-content/20">·</span>
          <a
            href={routeHref('privacy')}
            data-route="privacy"
            className="transition-colors hover:text-base-content/70"
          >
            Privacy Policy
          </a>
        </div>
        Built with React, Tailwind & Motion
      </footer>
    </>
  );
};

export const SponsorButton = ({
  onClick,
  hidden = false,
}: {
  onClick: () => void;
  hidden?: boolean;
}) => {
  const reduce = useReducedMotion();

  return (
    <motion.button
      onClick={onClick}
      data-sponsor-trigger
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      initial={false}
      animate={{
        opacity: hidden ? 0 : 1,
        y: hidden ? 12 : 0,
      }}
      transition={spring}
      whileHover={reduce || hidden ? undefined : { y: -2 }}
      whileTap={reduce || hidden ? undefined : press}
      className={`fixed bottom-6 right-6 z-50 flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-content shadow-lg shadow-black/20 ${
        hidden ? 'pointer-events-none' : ''
      }`}
      aria-label="Sponsor this project"
    >
      <FaHeart className="h-4 w-4" />
      Sponsor
    </motion.button>
  );
};

export default PageLayout;
