/**
 * `GET /api/cards/:card` — the SVG cards, one renderer per card name.
 */
import about from '../cards/about.ts';
import activityGraph from '../cards/activity-graph.ts';
import banner from '../cards/banner.ts';
import contact from '../cards/contact.ts';
import { errorCard } from '../cards/error.ts';
import profile from '../cards/profile.ts';
import stack from '../cards/stack.ts';
import stats from '../cards/stats.ts';
import streak from '../cards/streak.ts';
import topLangs from '../cards/top-langs.ts';
import type { CardRenderer } from '../cards/types.ts';
import { json, svg, type RouteHandler } from '../http/response.ts';

const cards: Record<string, CardRenderer> = {
  about,
  'activity-graph': activityGraph,
  banner,
  contact,
  profile,
  stack,
  stats,
  streak,
  'top-langs': topLangs,
};

const cardsRoute: RouteHandler = async (context) => {
  const name = (context.params.card ?? '').trim().toLowerCase();
  const render = cards[name];
  if (!render) {
    return json({ error: 'Unknown card' }, { status: 404 });
  }

  try {
    const result = await render({
      params: context.params,
      query: context.url.searchParams,
    });
    // Error cards stay uncached, exactly like the old handlers, so a transient
    // upstream failure is retried on the next view.
    const failed = (result.status ?? 200) >= 400;
    return svg(result.svg, {
      status: result.status,
      maxAge: failed ? undefined : (result.maxAgeSeconds ?? 900),
    });
  } catch (error) {
    console.error(`card/${name} failed:`, error);
    return svg(errorCard('Service error'), { status: 502, maxAge: 60 });
  }
};

export default cardsRoute;
