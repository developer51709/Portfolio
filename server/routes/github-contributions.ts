/**
 * The contribution calendar for the home page, one year of daily counts.
 *
 * Uses the GraphQL contributions collection when a token is configured; the
 * calendar only changes when a contribution lands, so it is cached for a while.
 */
import {
  json,
  queryValue,
  requireEnv,
  type RouteContext,
} from '../http/response.ts';

const GITHUB_API = 'https://api.github.com';

const cache = new Map<string, { data: unknown; expires: number }>();
const CACHE_TTL_MS = 30 * 60 * 1000;

interface ContributionDay {
  date: string;
  count: number | null;
  level: number;
}

interface ContributionCalendar {
  total: number;
  from: string | null;
  to: string | null;
  weeks: Array<Array<ContributionDay | null>>;
}

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data as T;
  cache.delete(key);
  return null;
}

function setCached(key: string, data: unknown): void {
  cache.set(key, { data, expires: Date.now() + CACHE_TTL_MS });
}

/**
 * Groups days into Sunday-first weeks for the calendar grid. A day missing
 * from a week (a partial first or last week) stays null so the graph keeps
 * its column alignment.
 */
function groupIntoWeeks(
  days: ContributionDay[],
): Array<Array<ContributionDay | null>> {
  const byWeek = new Map<string, Array<ContributionDay | null>>();
  for (const day of days) {
    const date = new Date(`${day.date}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) continue;
    const weekday = date.getUTCDay();
    const start = new Date(date);
    start.setUTCDate(start.getUTCDate() - weekday);
    const key = start.toISOString().slice(0, 10);
    let week = byWeek.get(key);
    if (!week) {
      week = new Array(7).fill(null);
      byWeek.set(key, week);
    }
    week[weekday] = day;
  }
  return [...byWeek.values()];
}

/**
 * GitHub's own levels are relative quartiles of the year's daily counts, so
 * reproduce that for the GraphQL path.
 */
function applyContributionLevels(days: ContributionDay[]): void {
  const counts = days
    .map((day) => day.count ?? 0)
    .filter((count) => count > 0)
    .sort((a, b) => a - b);
  if (counts.length === 0) {
    for (const day of days) day.level = 0;
    return;
  }
  const at = (p: number): number =>
    counts[Math.min(counts.length - 1, Math.floor(p * (counts.length - 1)))] ??
    0;
  const t1 = at(0.25);
  const t2 = at(0.5);
  const t3 = at(0.75);
  for (const day of days) {
    const count = day.count ?? 0;
    day.level =
      count <= 0 ? 0 : count <= t1 ? 1 : count <= t2 ? 2 : count <= t3 ? 3 : 4;
  }
}

async function graphqlContributionCalendar(
  username: string,
  token: string,
): Promise<ContributionCalendar> {
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 1);

  const query = `query ($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`;

  const response = await fetch(`${GITHUB_API}/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'portfolio-contributions',
    },
    body: JSON.stringify({
      query,
      variables: {
        login: username,
        from: from.toISOString(),
        to: to.toISOString(),
      },
    }),
  });

  if (!response.ok) throw new Error(`GitHub GraphQL HTTP ${response.status}`);
  const payload = (await response.json()) as {
    errors?: Array<{ message?: string }>;
    data?: {
      user?: {
        contributionsCollection?: {
          contributionCalendar?: {
            totalContributions?: number;
            weeks?: Array<{
              contributionDays?: Array<{
                date: string;
                contributionCount?: number;
              }>;
            }>;
          };
        };
      };
    };
  };
  if (payload.errors?.length) {
    throw new Error(payload.errors[0]?.message || 'GitHub GraphQL error');
  }

  const calendar =
    payload.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) throw new Error('GitHub returned no contribution calendar');

  const days: ContributionDay[] = (calendar.weeks ?? [])
    .flatMap((week) => week.contributionDays ?? [])
    .map((day) => ({
      date: day.date,
      count: Number(day.contributionCount ?? 0),
      level: 0,
    }));
  applyContributionLevels(days);

  return {
    total: Number(calendar.totalContributions ?? 0),
    from: days[0]?.date ?? null,
    to: days[days.length - 1]?.date ?? null,
    weeks: groupIntoWeeks(days),
  };
}

export default async function githubContributions(
  context: RouteContext,
): Promise<Response> {
  const username = queryValue(context, 'username');
  if (!username || !/^[a-zA-Z0-9-]+$/.test(username)) {
    return json({ error: 'A valid `username` is required' }, { status: 400 });
  }

  const token = requireEnv('GITHUB_TOKEN');

  const cacheKey = `contributions:${username}`;
  const cached = getCached<ContributionCalendar>(cacheKey);
  if (cached) return json(cached);

  try {
    const calendar = await graphqlContributionCalendar(username, token);
    setCached(cacheKey, calendar);
    return json(calendar);
  } catch (err) {
    console.error('github-contributions error:', err);
    return json({ error: 'Failed to fetch contributions' }, { status: 502 });
  }
}
