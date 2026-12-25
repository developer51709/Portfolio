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

export interface GithubRelease {
  id: string;
  tag: string;
  name: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string;
  htmlUrl: string;
  author: string;
}

interface ReleasePayload {
  id?: number;
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  created_at?: string | null;
  html_url?: string;
  author?: { login?: string };
}

function releaseInfo(payload: ReleasePayload): GithubRelease {
  return {
    id: String(payload.id ?? payload.tag_name ?? ''),
    tag: payload.tag_name ?? '',
    name: payload.name ?? payload.tag_name ?? '',
    body: payload.body ?? '',
    draft: Boolean(payload.draft),
    prerelease: Boolean(payload.prerelease),
    publishedAt: payload.published_at ?? payload.created_at ?? '',
    htmlUrl: payload.html_url ?? '',
    author: payload.author?.login ?? '',
  };
}

export async function listReleases(
  owner: string,
  name: string,
): Promise<GithubRelease[]> {
  const payload = await githubJson<ReleasePayload[]>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases?per_page=30`,
    {},
    `${owner}/${name} releases`,
  );
  return Array.isArray(payload) ? payload.map(releaseInfo) : [];
}

export async function createRelease(
  owner: string,
  name: string,
  input: {
    tag: string;
    title?: string;
    body?: string;
    draft?: boolean;
    prerelease?: boolean;
    target?: string;
  },
): Promise<GithubRelease> {
  const tag = input.tag.trim();
  if (!tag || tag.length > 100) {
    throw new HttpError(400, 'tag is required (at most 100 characters)');
  }
  const payload = await githubJson<ReleasePayload>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases`,
    {
      method: 'POST',
      body: JSON.stringify({
        tag_name: tag,
        name: (input.title ?? tag).slice(0, 120),
        body: (input.body ?? '').slice(0, 20_000),
        draft: Boolean(input.draft),
        prerelease: Boolean(input.prerelease),
        ...(input.target ? { target_commitish: input.target } : {}),
      }),
    },
    `${owner}/${name} release`,
  );
  return releaseInfo(payload);
}

export async function deleteGithubRepo(
  owner: string,
  name: string,
): Promise<void> {
  const response = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    { method: 'DELETE' },
  );
  if (!response.ok && response.status !== 404) {
    throw new HttpError(502, githubReason(response.status, `${owner}/${name}`));
  }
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

const RAW_MEDIA_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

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
  const extensionIndex = path.lastIndexOf('.');
  const extension =
    extensionIndex >= 0 ? path.slice(extensionIndex).toLowerCase() : '';
  const upstreamType =
    response.headers.get('content-type') ?? 'application/octet-stream';
  const isJsonPlaceholder = upstreamType.includes('github.raw+json');
  const contentType =
    RAW_MEDIA_TYPES[extension] ??
    (isJsonPlaceholder ? 'text/plain; charset=utf-8' : upstreamType);
  return new Response(bytes(body), {
    headers: {
      'content-type': contentType,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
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

interface BranchFileEntry {
  path: string;
  mode: string;
  type: 'blob' | 'commit';
  sha: string;
}

interface TreeChangeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'commit';
  sha: string | null;
}

const repoApi = (owner: string, name: string): string =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

const startsInside = (path: string, parent: string): boolean =>
  path === parent || path.startsWith(`${parent}/`);

const ancestorPaths = (path: string): string[] => {
  const parts = path.split('/');
  const ancestors: string[] = [];
  for (let index = 1; index < parts.length; index += 1) {
    ancestors.push(parts.slice(0, index).join('/'));
  }
  return ancestors;
};

async function branchHead(
  owner: string,
  name: string,
  branch: string,
): Promise<{ commitSha: string; treeSha: string }> {
  const subject = `${owner}/${name}/${branch}`;
  const base = repoApi(owner, name);
  const ref = await githubJson<{ object?: { sha?: string } }>(
    `${base}/git/ref/heads/${contentsPath(branch)}`,
    {},
    subject,
  );
  const commitSha = ref.object?.sha ?? '';
  if (!commitSha) {
    throw new HttpError(502, `GitHub returned no head commit for ${branch}`);
  }
  const commit = await githubJson<{ tree?: { sha?: string } }>(
    `${base}/git/commits/${commitSha}`,
    {},
    subject,
  );
  const treeSha = commit.tree?.sha ?? '';
  if (!treeSha) {
    throw new HttpError(502, `GitHub returned no tree for ${branch}`);
  }
  return { commitSha, treeSha };
}

/** Every file and submodule path on a branch; used to detect service files. */
export async function listRepoPaths(
  owner: string,
  name: string,
  branch: string,
): Promise<string[]> {
  const { entries } = await listBranchFiles(owner, name, branch);
  return entries
    .filter((entry) => entry.type === 'blob')
    .map((entry) => entry.path);
}

/** Every file and submodule on a branch, with the tree they belong to. */
async function listBranchFiles(
  owner: string,
  name: string,
  branch: string,
): Promise<{
  commitSha: string;
  treeSha: string;
  entries: BranchFileEntry[];
}> {
  const head = await branchHead(owner, name, branch);
  const payload = await githubJson<{
    tree?: Array<{
      path?: string;
      mode?: string;
      type?: string;
      sha?: string;
    }>;
    truncated?: boolean;
  }>(
    `${repoApi(owner, name)}/git/trees/${head.treeSha}?recursive=1`,
    {},
    `${owner}/${name}/${branch}`,
  );
  if (payload.truncated) {
    throw new HttpError(
      413,
      'This repository is too large to change through the web editor. Use git instead.',
    );
  }
  const entries: BranchFileEntry[] = [];
  for (const entry of payload.tree ?? []) {
    if (
      !entry.path ||
      !entry.mode ||
      !entry.sha ||
      (entry.type !== 'blob' && entry.type !== 'commit')
    ) {
      continue;
    }
    entries.push({
      path: entry.path,
      mode: entry.mode,
      type: entry.type,
      sha: entry.sha,
    });
  }
  return { ...head, entries };
}

async function commitFileChanges(
  owner: string,
  name: string,
  branch: string,
  head: { commitSha: string; treeSha: string },
  changes: TreeChangeEntry[],
  message: string,
): Promise<{ commit: string; branch: string }> {
  const subject = `${owner}/${name}/${branch}`;
  const base = repoApi(owner, name);
  const tree = await githubJson<{ sha?: string }>(
    `${base}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({ base_tree: head.treeSha, tree: changes }),
    },
    subject,
  );
  if (!tree.sha) {
    throw new HttpError(502, 'GitHub returned no tree for the change');
  }
  const commit = await githubJson<{ sha?: string }>(
    `${base}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message,
        tree: tree.sha,
        parents: [head.commitSha],
      }),
    },
    subject,
  );
  if (!commit.sha) {
    throw new HttpError(502, 'GitHub returned no commit for the change');
  }
  await githubJson(
    `${base}/git/refs/heads/${contentsPath(branch)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: false }),
    },
    subject,
  );
  return { commit: commit.sha, branch };
}

export interface CreateEntryInput {
  path: string;
  type: 'file' | 'dir';
  branch: string;
}

export async function createEntry(
  owner: string,
  name: string,
  input: CreateEntryInput,
): Promise<{
  path: string;
  type: 'file' | 'dir';
  sha: string;
  commit: string;
  branch: string;
}> {
  const path = normalizeRepoPath(input.path);
  if (!path) throw new HttpError(400, 'path is required');
  const { entries } = await listBranchFiles(owner, name, input.branch);
  if (entries.some((entry) => startsInside(entry.path, path))) {
    throw new HttpError(409, `Something already exists at ${path}`);
  }
  const fileAncestor = ancestorPaths(path).find((ancestor) =>
    entries.some((entry) => entry.path === ancestor),
  );
  if (fileAncestor) {
    throw new HttpError(409, `A file already exists at ${fileAncestor}`);
  }
  // Git cannot store an empty folder, so a new folder gets a .gitkeep file.
  const target =
    input.type === 'dir' && !path.endsWith('/.gitkeep')
      ? `${path}/.gitkeep`
      : path;
  const message =
    input.type === 'dir' ? `Create folder ${path}` : `Create file ${path}`;
  const result = await writeFile(owner, name, {
    path: target,
    content: '',
    message,
    branch: input.branch,
  });
  return {
    path,
    type: input.type,
    sha: result.sha,
    commit: result.commit,
    branch: result.branch,
  };
}

export interface RenameEntryInput {
  path: string;
  newPath: string;
  branch: string;
  message?: string;
}

export async function renameEntry(
  owner: string,
  name: string,
  input: RenameEntryInput,
): Promise<{ from: string; path: string; branch: string; commit: string }> {
  const from = normalizeRepoPath(input.path);
  const to = normalizeRepoPath(input.newPath);
  if (!from || !to) {
    throw new HttpError(400, 'path and newPath are required');
  }
  if (from === to) throw new HttpError(400, 'Use a different path');
  if (to.startsWith(`${from}/`)) {
    throw new HttpError(400, 'A path cannot move inside itself');
  }
  const head = await listBranchFiles(owner, name, input.branch);
  const { entries } = head;
  const moved = entries.filter((entry) => startsInside(entry.path, from));
  if (moved.length === 0) {
    throw new HttpError(404, 'That path was not found on this branch');
  }
  const remaining = entries.filter((entry) => !startsInside(entry.path, from));
  if (remaining.some((entry) => startsInside(entry.path, to))) {
    throw new HttpError(409, `Something already exists at ${to}`);
  }
  const fileAncestor = ancestorPaths(to).find((ancestor) =>
    remaining.some((entry) => entry.path === ancestor),
  );
  if (fileAncestor) {
    throw new HttpError(409, `A file already exists at ${fileAncestor}`);
  }
  const changes: TreeChangeEntry[] = [];
  for (const entry of moved) {
    changes.push(
      {
        path: `${to}${entry.path.slice(from.length)}`,
        mode: entry.mode,
        type: entry.type,
        sha: entry.sha,
      },
      {
        path: entry.path,
        mode: entry.mode,
        type: entry.type,
        sha: null,
      },
    );
  }
  const message =
    input.message?.trim().slice(0, 200) || `Rename ${from} to ${to}`;
  const result = await commitFileChanges(
    owner,
    name,
    input.branch,
    head,
    changes,
    message,
  );
  return { from, path: to, ...result };
}

export interface DeleteEntryInput {
  path: string;
  branch: string;
  message?: string;
}

export async function deleteEntry(
  owner: string,
  name: string,
  input: DeleteEntryInput,
): Promise<{
  path: string;
  branch: string;
  commit: string;
  deleted: number;
}> {
  const target = normalizeRepoPath(input.path);
  if (!target) throw new HttpError(400, 'path is required');
  const head = await listBranchFiles(owner, name, input.branch);
  const { entries } = head;
  const removed = entries.filter((entry) => startsInside(entry.path, target));
  if (removed.length === 0) {
    throw new HttpError(404, 'That path was not found on this branch');
  }
  const changes: TreeChangeEntry[] = removed.map((entry) => ({
    path: entry.path,
    mode: entry.mode,
    type: entry.type,
    sha: null,
  }));
  const message = input.message?.trim().slice(0, 200) || `Delete ${target}`;
  const result = await commitFileChanges(
    owner,
    name,
    input.branch,
    head,
    changes,
    message,
  );
  return { path: target, ...result, deleted: removed.length };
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
