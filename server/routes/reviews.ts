/**
 * Public reviews: the approved list, visitor Discord sign-in and submissions.
 *
 * A visitor signs in with Discord through this site's own application, but the
 * session is separate from the owner's admin session: the `identify` scope only
 * proves who wrote the review, and a review stays invisible until the owner
 * approves it in the console.
 *
 * The callback never returns JSON to the browser: a failed sign-in redirects
 * back to `/reviews` with a short reason, so the popup can explain it in plain
 * words instead of showing a bare error page.
 */
import {
  buildCookie,
  discordAuthorizeUrl,
  discordConfig,
  exchangeDiscordCode,
  fetchDiscordProfile,
  isSameOrigin,
  isSecureRequest,
  OAuthStates,
  parseCookies,
  parseDiscordLoginClient,
  requestOrigin,
  Sessions,
} from '../auth.ts';
import { rateLimiter } from '../http/rate-limit.ts';
import {
  HttpError,
  json,
  redirect,
  type RouteContext,
} from '../http/response.ts';
import {
  createReview,
  listApprovedReviews,
  publicReview,
  syncReviewAuthor,
  type ReviewAuthor,
} from '../reviews.ts';

const REVIEWER_COOKIE = 'nyxen_reviewer';
const REVIEW_STATE_COOKIE = 'nyxen_review_state';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

export interface ReviewRoutes {
  list(context: RouteContext): Promise<Response>;
  session(context: RouteContext): Promise<Response>;
  login(context: RouteContext): Promise<Response>;
  callback(context: RouteContext): Promise<Response>;
  submit(context: RouteContext): Promise<Response>;
}

export function createReviewRoutes(dataDir: string): ReviewRoutes {
  const sessions = new Sessions<ReviewAuthor>();
  const states = new OAuthStates();
  const loginLimited = rateLimiter(10, 60_000);
  const submitLimited = rateLimiter(5, 10 * 60_000);

  const sessionUser = async (
    context: RouteContext,
  ): Promise<ReviewAuthor | null> => {
    const cookies = parseCookies(context.request.headers.get('cookie'));
    return sessions.get(cookies[REVIEWER_COOKIE]);
  };

  const clearState = (context: RouteContext): string =>
    buildCookie(REVIEW_STATE_COOKIE, '', {
      maxAgeSeconds: 0,
      secure: isSecureRequest(context),
    });

  return {
    async list() {
      return json(
        { reviews: await listApprovedReviews(dataDir) },
        { headers: { 'cache-control': 'no-store' } },
      );
    },

    async session(context) {
      const user = await sessionUser(context);
      return json(
        {
          authenticated: Boolean(user),
          user,
          configured: Boolean(discordConfig(requestOrigin(context))),
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    },

    async login(context) {
      if (loginLimited(context)) {
        throw new HttpError(
          429,
          'Too many sign-in attempts, try again shortly',
        );
      }
      const discord = discordConfig(
        requestOrigin(context),
        '/api/reviews/callback',
      );
      if (!discord) {
        throw new HttpError(503, 'Discord sign-in is not configured yet');
      }

      const state = states.create();
      return redirect(
        discordAuthorizeUrl(
          discord,
          state,
          undefined,
          parseDiscordLoginClient(context.url.searchParams.get('client')),
        ),
        [
        buildCookie(REVIEW_STATE_COOKIE, state, {
          maxAgeSeconds: 600,
          secure: isSecureRequest(context),
        }),
      ]);
    },

    async callback(context) {
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/reviews/callback');
      const back = (reason: string): Response =>
        redirect(`/reviews?review=${reason}`);

      if (!discord) return back('unavailable');

      const params = context.url.searchParams;
      const cookies = parseCookies(context.request.headers.get('cookie'));
      const state = params.get('state');
      if (
        !state ||
        cookies[REVIEW_STATE_COOKIE] !== state ||
        !states.consume(state)
      ) {
        return back('expired');
      }
      if (params.get('error')) return back('denied');

      const code = params.get('code');
      if (!code) return back('failed');

      const token = await exchangeDiscordCode(discord, code);
      if (!token) return back('failed');

      const profile = await fetchDiscordProfile(token);
      if (!profile) return back('failed');
      // Signing in again also refreshes the reviews this account already wrote.
      await syncReviewAuthor(dataDir, profile);

      const session = await sessions.create(profile);
      return redirect('/reviews?review=1', [
        buildCookie(REVIEWER_COOKIE, session, {
          maxAgeSeconds: SESSION_SECONDS,
          secure: isSecureRequest(context),
        }),
        clearState(context),
      ]);
    },

    async submit(context) {
      const user = await sessionUser(context);
      if (!user) {
        throw new HttpError(401, 'Sign in with Discord to leave a review');
      }
      if (!isSameOrigin(context)) {
        throw new HttpError(403, 'Cross-origin request rejected');
      }
      if (submitLimited(context)) {
        throw new HttpError(
          429,
          'Too many reviews from this address. Try again later',
        );
      }

      const review = await createReview(
        dataDir,
        user,
        (context.body as { review?: unknown } | null)?.review,
      );
      return json(
        { review: publicReview(review) },
        { status: 201, headers: { 'cache-control': 'no-store' } },
      );
    },
  };
}
