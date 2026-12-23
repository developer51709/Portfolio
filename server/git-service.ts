/**
 * GitHub operations for commission repositories.
 *
 * Every call uses GITHUB_TOKEN on the server. Clients never see that token:
 * the browser talks to our API, and the git CLI sends a client token to the
 * git subdomain, where the server checks access and then relays the Git smart
 * HTTP request to GitHub with the owner's token.
 */
import { isUtf8 } from 'node:buffer';
import type { Config } from './config.ts';
import { HttpError, bytes } from './http/response.ts';
import { GIT_OWNER_PATTERN, GIT_REPO_PATTERN } from './git.ts';

const GITHUB_API = 'https://api.github.com';
const GITHUB_WEB = 'https://github.com';

export function githubConfigured(): boolean {
  return Boolean(process.env.GITHUB_TOKEN?.trim());
}

function githubToken(): string {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) throw new HttpError(503, 'GITHUB_TOKEN is not configured');
  return token;
}

function githubReason(status: number, subject: string): string {
  if (status === 401) return 'GITHUB_TOKEN was rejected';
  if (status === 403) {
    return `GitHub refused access to ${subject}. Check that GITHUB_TOKEN can read and write repositories.`;
  }
  if (status === 404) {
    return `${subject} was not found, or GITHUB_TOKEN cannot see it`;
  }
  if (status === 409) {
    return 'The file changed since you opened it. Reload and try again.';
  }
  if (status === 422) return `GitHub rejected the change to ${subject}`;
  if (status === 429) return 'GitHub rate limit reached. Try again shortly.';
  return `GitHub answered ${status} for ${subject}`;
}

async function githubFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const token = githubToken();
  try {
    return await fetch(`${GITHUB_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'nyxen-commissions',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: init.signal ?? AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new HttpError(
      502,
      `Could not reach GitHub: ${(error as Error).message}`,
    );
  }
}

async function githubJson<T>(
  path: string,
  init: RequestInit = {},
  subject = 'GitHub',
): Promise<T> {
  const response = await githubFetch(path, init);
  if (!response.ok) {
    throw new HttpError(
      response.status === 401 ? 502 : response.status === 404 ? 404 : 502,
      githubReason(response.status, subject),
    );
  }
  return (await response.json()) as T;
}

export interface GitHubAccount {
  login: string;
  name: string;
  avatar: string;
}

export async function getGithubAccount(): Promise<GitHubAccount> {
  const user = await githubJson<{
    login?: string;
    name?: string | null;
    avatar_url?: string;
  }>('/user', {}, 'the GitHub account');
  if (!user.login) {
    throw new HttpError(502, 'GitHub did not return a login for the token');
  }
  return {
    login: user.login,
    name: user.name ?? '',
    avatar: user.avatar_url ?? '',
  };
}

export interface GithubRepoInfo {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  description: string;
  private: boolean;
  updatedAt: string;
  htmlUrl: string;
  canPush: boolean;
}

interface RepoPayload {
  name?: string;
  full_name?: string;
  default_branch?: string;
  description?: string | null;
  private?: boolean;
  updated_at?: string;
  html_url?: string;
  owner?: { login?: string };
  permissions?: { push?: boolean; admin?: boolean };
}

function repoInfo(payload: RepoPayload, fallbackOwner = ''): GithubRepoInfo {
  const owner = payload.owner?.login ?? fallbackOwner;
  const name = payload.name ?? '';
  if (!owner || !name) {
    throw new HttpError(502, 'GitHub returned an incomplete repository');
  }
  return {
    owner,
    name,
    fullName: payload.full_name ?? `${owner}/${name}`,
    defaultBranch: payload.default_branch ?? 'main',
    description: payload.description ?? '',
    private: Boolean(payload.private),
    updatedAt: payload.updated_at ?? '',
    htmlUrl: payload.html_url ?? `${GITHUB_WEB}/${owner}/${name}`,
    canPush: Boolean(payload.permissions?.push || payload.permissions?.admin),
  };
}

export async function listOwnedRepos(): Promise<GithubRepoInfo[]> {
  const account = await getGithubAccount();
  const repos: GithubRepoInfo[] = [];
  for (let page = 1; page <= 3; page += 1) {
    const batch = await githubJson<RepoPayload[]>(
      `/user/repos?affiliation=owner&visibility=all&sort=updated&per_page=100&page=${page}`,
      {},
      'your repositories',
    );
    if (!Array.isArray(batch)) break;
    repos.push(...batch.map((entry) => repoInfo(entry, account.login)));
    if (batch.length < 100) break;
  }
  return repos.filter(
    (repo) => repo.owner.toLowerCase() === account.login.toLowerCase(),
  );
}

export async function getRepo(
  owner: string,
  name: string,
): Promise<GithubRepoInfo> {
  if (!GIT_OWNER_PATTERN.test(owner) || !GIT_REPO_PATTERN.test(name)) {
    throw new HttpError(400, 'That is not a GitHub repository name');
  }
  const payload = await githubJson<RepoPayload>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    {},
    `${owner}/${name}`,
  );
  return repoInfo(payload, owner);
}

export async function createRepo(input: {
  name: string;
  private: boolean;
  description: string;
}): Promise<GithubRepoInfo> {
  if (
    !GIT_REPO_PATTERN.test(input.name) ||
    input.name === '.' ||
    input.name === '..' ||
    input.name.endsWith('.git')
  ) {
    throw new HttpError(
      400,
      'Use letters, numbers, dots, dashes or underscores',
    );
  }
  const payload = await githubJson<RepoPayload>(
    '/user/repos',
    {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        private: input.private,
        description: input.description,
        auto_init: true,
      }),
    },
    input.name,
  );
  return repoInfo(payload);
}

export interface GitTreeEntry {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'submodule' | 'symlink';
  size: number;
  sha: string;
}

interface ContentPayload {
  name?: string;
  path?: string;
  sha?: string;
  size?: number;
  type?: string;
  content?: string;
  encoding?: string;
  download_url?: string | null;
  target?: string;
}

function normalizeContentType(value: string | undefined): GitTreeEntry['type'] {
  if (value === 'dir' || value === 'file' || value === 'symlink') return value;
  if (value === 'submodule') return 'submodule';
  return 'file';
}

/** Reject empty segments, parent links and leading slashes before asking GitHub. */
export function normalizeRepoPath(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new HttpError(400, 'path must be a string');
  }
  const path = value.trim().replace(/^\/+|\/+$/g, '');
  if (!path) return '';
  if (path.length > 1000) throw new HttpError(400, 'The path is too long');
  const parts = path.split('/');
  if (
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        part.includes('\\') ||
        part.includes('\0'),
    )
  ) {
    throw new HttpError(400, 'That is not a valid repository path');
  }
  return parts.join('/');
}

export function normalizeRef(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string')
    throw new HttpError(400, 'ref must be a string');
  const ref = value.trim();
  if (
    !ref ||
    ref.length > 200 ||
    !/^[A-Za-z0-9._/-]+$/.test(ref) ||
    ref.includes('..') ||
    ref.startsWith('/') ||
    ref.endsWith('/')
  ) {
    throw new HttpError(400, 'That is not a valid branch name');
  }
  return ref;
}

const contentsPath = (path: string): string =>
  path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');

export async function listTree(
  owner: string,
  name: string,
  path: string,
  ref: string,
): Promise<GitTreeEntry[]> {
  const suffix = path ? `/${contentsPath(path)}` : '';
  const query = `?ref=${encodeURIComponent(ref)}`;
  const payload = await githubJson<ContentPayload | ContentPayload[]>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents${suffix}${query}`,
    {},
    `${owner}/${name}${path ? `/${path}` : ''}`,
  );
  if (!Array.isArray(payload)) {
    throw new HttpError(400, 'That path is a file, not a folder');
  }
  return payload
    .map((entry) => ({
      name: entry.name ?? '',
      path: entry.path ?? '',
      type: normalizeContentType(entry.type),
      size: Number.isFinite(entry.size) ? Number(entry.size) : 0,
      sha: entry.sha ?? '',
    }))
    .filter((entry) => entry.name)
    .sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') return -1;
      if (a.type !== 'dir' && b.type === 'dir') return 1;
      return a.name.localeCompare(b.name);
    });
}

export interface GithubFile {
  name: string;
  path: string;
  sha: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
  content: string | null;
}

export async function readFile(
  owner: string,
  name: string,
  path: string,
  ref: string,
): Promise<GithubFile> {
  if (!path) throw new HttpError(400, 'path is required');
  const url = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${contentsPath(path)}?ref=${encodeURIComponent(ref)}`;
  const payload = await githubJson<ContentPayload>(
    url,
    {},
    `${owner}/${name}/${path}`,
  );
  if (Array.isArray(payload)) {
    throw new HttpError(400, 'That path is a folder, not a file');
  }
  const size = Number.isFinite(payload.size) ? Number(payload.size) : 0;
  if (payload.type === 'submodule' || payload.type === 'symlink') {
    return {
      name: payload.name ?? path.split('/').pop() ?? path,
      path: payload.path ?? path,
      sha: payload.sha ?? '',
      size,
      binary: payload.type === 'symlink' ? false : true,
      tooLarge: false,
      content: payload.target ?? null,
    };
  }
  if (typeof payload.content !== 'string') {
    return {
      name: payload.name ?? path.split('/').pop() ?? path,
      path: payload.path ?? path,
      sha: payload.sha ?? '',
      size,
      binary: false,
      tooLarge: true,
      content: null,
    };
  }
  const raw =
    payload.encoding === 'base64'
      ? Buffer.from(payload.content.replace(/\s+/g, ''), 'base64')
      : Buffer.from(payload.content, 'utf8');
  const binary = raw.includes(0) || !isUtf8(raw);
  const content = binary ? null : raw.toString('utf8');
  return {
    name: payload.name ?? path.split('/').pop() ?? path,
    path: payload.path ?? path,
    sha: payload.sha ?? '',
    size: size || raw.byteLength,
    binary,
    tooLarge: false,
    content,
  };
}

export async function readRawFile(
  owner: string,
  name: string,
  path: string,
  ref: string,
): Promise<Response> {
  if (!path) throw new HttpError(400, 'path is required');
  const url = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${contentsPath(path)}?ref=${encodeURIComponent(ref)}`;
  const response = await githubFetch(url, {
    headers: { Accept: 'application/vnd.github.raw+json' },
  });
  if (!response.ok) {
    throw new HttpError(
      response.status === 404 ? 404 : 502,
      githubReason(response.status, `${owner}/${name}/${path}`),
    );
  }
  const body = Buffer.from(await response.arrayBuffer());
  return new Response(bytes(body), {
    headers: {
      'content-type':
        response.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'no-store',
    },
  });
}

export async function writeFile(
  owner: string,
  name: string,
  input: {
    path: string;
    content: string;
    message: string;
    sha?: string;
    branch: string;
  },
): Promise<{ path: string; sha: string; commit: string; branch: string }> {
  const url = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${contentsPath(input.path)}`;
  const payload = await githubJson<{
    content?: { sha?: string };
    commit?: { sha?: string };
  }>(
    url,
    {
      method: 'PUT',
      body: JSON.stringify({
        message: input.message,
        content: Buffer.from(input.content, 'utf8').toString('base64'),
        branch: input.branch,
        ...(input.sha ? { sha: input.sha } : {}),
      }),
    },
    `${owner}/${name}/${input.path}`,
  );
  return {
    path: input.path,
    sha: payload.content?.sha ?? '',
    commit: payload.commit?.sha ?? '',
    branch: input.branch,
  };
}

/** Relay Git smart HTTP to GitHub with the owner's token. */
export async function proxyGithubGit(
  config: Config,
  owner: string,
  name: string,
  action: string,
  search: string,
  request: Request,
): Promise<Response> {
  const token = githubToken();
  const method = request.method.toUpperCase();
  const headers: Record<string, string> = {
    Authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
    'User-Agent': request.headers.get('user-agent') ?? 'git/2.0',
    Accept: request.headers.get('accept') ?? '*/*',
  };
  const contentType = request.headers.get('content-type');
  if (contentType) headers['content-type'] = contentType;
  const gitProtocol = request.headers.get('git-protocol');
  if (gitProtocol) headers['git-protocol'] = gitProtocol;

  let body: Buffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = Buffer.from(await request.arrayBuffer());
    if (raw.byteLength > config.maxGitBodyBytes) {
      throw new HttpError(413, 'The git request body is too large');
    }
    body = raw;
  }

  const upstream = `${GITHUB_WEB}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}.git/${action}${search}`;
  let response: Response;
  try {
    response = await fetch(upstream, {
      method,
      headers,
      body: body ? bytes(body) : undefined,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    throw new HttpError(
      502,
      `Could not reach GitHub git: ${(error as Error).message}`,
    );
  }

  if (!response.ok && response.status !== 401) {
    // Keep GitHub's status so git can show the reason (for example a token
    // that cannot push), but never pass GitHub's auth challenge through.
    const text = await response.text().catch(() => '');
    return new Response(
      text || githubReason(response.status, `${owner}/${name}`),
      {
        status: response.status,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        },
      },
    );
  }
  if (response.status === 401) {
    throw new HttpError(502, 'GitHub rejected GITHUB_TOKEN for git access');
  }

  const payload = Buffer.from(await response.arrayBuffer());
  return new Response(bytes(payload), {
    status: response.status,
    headers: {
      'content-type':
        response.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'no-store',
    },
  });
}
