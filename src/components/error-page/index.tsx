import { motion, useReducedMotion } from 'motion/react';
import { FaArrowLeft } from 'react-icons/fa';
import { CustomError } from '../../constants/errors';
import { routeHref } from '../../hooks/usePathRoute';
import { fadeUp, press } from '../../utils/motion';

/**
 * Render the ErrorPage component.
 *
 * Uses the same surfaces and type as the rest of the site: one plain card, the
 * status as the big numeral, and a way back home.
 *
 * @param props - The props for the ErrorPage component.
 * @returns The rendered ErrorPage component.
 */
const ErrorPage = (props: CustomError) => {
  const reduce = useReducedMotion();

  // `relative z-10` lifts the card over the fixed site background.
  return (
    <div className="relative z-10 mx-auto flex min-h-[calc(100dvh-72px)] max-w-xl items-center px-4 py-10 lg:px-0">
      <motion.div
        variants={fadeUp}
        initial={reduce ? false : 'hidden'}
        animate="show"
        className="w-full rounded-[28px] bg-panel px-6 py-10 text-center sm:px-10 sm:py-12"
      >
        <p className="mb-6 inline-flex rounded-full bg-primary-soft px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
          Error
        </p>

        <p
          aria-hidden="true"
          className="text-[64px] font-semibold leading-none tracking-[-0.05em] text-primary sm:text-[80px]"
        >
          {props.status}
        </p>

        <h1 className="mt-5 text-2xl font-semibold tracking-[-0.02em] text-base-content sm:text-3xl">
          {props.title}
        </h1>

        <div className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-base-content/65">
          {props.subTitle}
        </div>

        <motion.a
          href={routeHref('')}
          data-route=""
          whileTap={reduce ? undefined : press}
          className="mt-8 inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-content"
        >
          <FaArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back home
        </motion.a>
      </motion.div>
    </div>
  );
};

export default ErrorPage;
