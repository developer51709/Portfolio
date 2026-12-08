/**
 * `GET /api/social-profile?platform=<platform>&handle=<handle>`
 *
 * Validation and caching policy only — every platform lives in
 * `services/social.ts`. CORS, method checks and the disk cache are handled by
 * the app and router, so this stays a single readable function.
 */
import {
  HttpError,
  json,
  type RouteContext,
  type RouteHandler,
} from '../http/response.ts';
import { lookupSocialProfile } from '../services/social.ts';

const socialProfile: RouteHandler = async ({ url }: RouteContext) => {
  const platform = (url.searchParams.get('platform') ?? '')
    .trim()
    .toLowerCase();
  const handle = (url.searchParams.get('handle') ?? '').trim();
  if (!platform || !handle) {
    return json(
      { error: '`platform` and `handle` are required' },
      { status: 400 },
    );
  }

  try {
    const { profile } = await lookupSocialProfile(platform, handle);
    if (!profile) {
      return json(
        { error: `No profile stats for ${platform}` },
        { status: 404 },
      );
    }
    return json(profile);
  } catch (error) {
    // A missing credential is a configuration problem, not an upstream failure;
    // let the app answer 503 with the variable that needs setting.
    if (error instanceof HttpError) throw error;
    console.error('social-profile error:', platform, error);
    return json({ error: 'Failed to fetch the profile' }, { status: 502 });
  }
};

export default socialProfile;
