/**
 * GitHub data for every README card, fetched once and reused.
 *
 * The cards are separate images, so this module concentrates the upstream calls
 * and the in-memory cache: one visit to a profile draws nine images from the
 * same data.
 */

export interface Day {
  c: number;
  day: number;
  today: boolean;
}

export interface Project {
  name: string;
  url: string;
  description: string;
  stars: number;
  fork: boolean;
  language: string | null;
}

export interface ReadmeData {
  name: string;
  login: string;
  repos: number;
  stars: number;
  followers: number;
  /** `[language, percent]`, sorted by size. */
  languages: Array<[string, number]>;
  contributions: number | null;
  weeks: Day[][] | null;
  streak: { current: number; longest: number } | null;
  projects: Project[];
}

const cache = new Map<string, { value: ReadmeData; expires: number }>();
const TTL_MS = 10 * 60 * 1000;

async function github(pathname: string, token?: string): Promise<unknown> {
  const response = await fetch(`https://api.github.com${pathname}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'sorenthedev-profile-card',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok)
    throw new Error(`GitHub request failed: ${response.status}`);
  return response.json();
}

interface Calendar {
  total: number;
  weeks: Day[][] | null;
  streak: { current: number; longest: number } | null;
}

function streakOf(counts: number[], todayIncluded = true) {
  let longest = 0;
  let run = 0;
  for (const count of counts) {
    run = count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let current = 0;
  let index = counts.length - 1;
  if (todayIncluded && index >= 0 && counts[index] === 0) index -= 1;
  for (; index >= 0 && (counts[index] ?? 0) > 0; index -= 1) current += 1;
  return { current, longest };
}

/** One year of contributions; rows line up Sunday-first like GitHub's graph. */
async function contributions(
  username: string,
  token: string,
): Promise<Calendar> {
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
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'sorenthedev-profile-card',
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
    throw new Error(payload.errors[0]?.message ?? 'GitHub GraphQL error');
  }
  const calendar =
    payload.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) throw new Error('GitHub returned no calendar');

  const todayKey = new Date().toISOString().slice(0, 10);
  const counts: number[] = [];
  const weeks = (calendar.weeks ?? []).map((week) => {
    const slots: Array<Day | null> = new Array(7).fill(null);
    for (const day of week.contributionDays ?? []) {
      const date = new Date(`${day.date}T00:00:00Z`);
      if (Number.isNaN(date.getTime())) continue;
      const count = Number(day.contributionCount ?? 0);
      counts.push(count);
      slots[date.getUTCDay()] = {
        c: count,
        day: date.getUTCDate(),
        today: day.date === todayKey,
      };
    }
    return slots;
  });

  const lastThree = weeks.slice(-3) as Day[][];
  return {
    total: Number(calendar.totalContributions ?? 0),
    weeks: lastThree.length ? lastThree : null,
    streak: counts.length ? streakOf(counts) : null,
  };
}

async function fetchData(username: string): Promise<ReadmeData> {
  const token = process.env.GITHUB_TOKEN;
  const profile = (await github(`/users/${username}`, token)) as Record<
    string,
    unknown
  >;

  const repos: Array<Record<string, unknown>> = [];
  for (let page = 1; page <= 3; page += 1) {
    const batch = (await github(
      `/users/${username}/repos?per_page=100&sort=updated&page=${page}`,
      token,
    )) as Array<Record<string, unknown>>;
    repos.push(
      ...batch.filter(
        (repo) =>
          !repo.fork &&
          (repo.owner as Record<string, unknown> | undefined)?.login ===
            username,
      ),
    );
    if (batch.length < 100) break;
  }

  const languageCounts = new Map<string, number>();
  for (const repo of repos) {
    const language = String(repo.language ?? '').trim();
    if (language) {
      languageCounts.set(language, (languageCounts.get(language) ?? 0) + 1);
    }
  }
  const top = [...languageCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6);
  const tagged = top.reduce((total, [, amount]) => total + amount, 0);
  const languages: Array<[string, number]> = top.map(([name, amount]) => [
    name,
    tagged ? (100 * amount) / tagged : 0,
  ]);

  const projects: Project[] = repos
    .slice()
    .sort(
      (a, b) =>
        Number(b.stargazers_count ?? 0) - Number(a.stargazers_count ?? 0) ||
        String(a.name).localeCompare(String(b.name)),
    )
    .slice(0, 4)
    .map((repo) => ({
      name: String(repo.name ?? ''),
      url: String(
        repo.html_url ?? `https://github.com/${username}/${repo.name}`,
      ),
      description: String(repo.description ?? '').trim(),
      stars: Number(repo.stargazers_count ?? 0),
      fork: Boolean(repo.fork),
      language: repo.language ? String(repo.language) : null,
    }));

  let calendar: Calendar | null = null;
  if (token) {
    try {
      calendar = await contributions(username, token);
    } catch (error) {
      console.error('readme cards contributions:', (error as Error).message);
    }
  }

  return {
    name: String(profile.name ?? username),
    login: username,
    repos: Number(profile.public_repos ?? repos.length),
    stars: repos.reduce(
      (total, repo) => total + Number(repo.stargazers_count ?? 0),
      0,
    ),
    followers: Number(profile.followers ?? 0),
    languages,
    contributions: calendar ? calendar.total : null,
    weeks: calendar?.weeks ?? null,
    streak: calendar?.streak ?? null,
    projects,
  };
}

export async function loadReadmeData(username: string): Promise<ReadmeData> {
  const hit = cache.get(username);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await fetchData(username);
  cache.set(username, { value, expires: Date.now() + TTL_MS });
  return value;
}

const avatars = new Map<string, { value: string | null; expires: number }>();

export async function loadAvatar(username: string): Promise<string | null> {
  const hit = avatars.get(username);
  if (hit && hit.expires > Date.now()) return hit.value;
  let value: string | null = null;
  try {
    const response = await fetch(
      `https://github.com/${encodeURIComponent(username)}.png?size=256`,
      { redirect: 'follow' },
    );
    if (response.ok) {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > 0 && buffer.length <= 1_500_000) {
        const type = response.headers.get('content-type') ?? 'image/png';
        value = `data:${type};base64,${buffer.toString('base64')}`;
      }
    }
  } catch {
    value = null;
  }
  avatars.set(username, { value, expires: Date.now() + 6 * 60 * 60 * 1000 });
  return value;
}
