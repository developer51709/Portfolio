/**
 * Commission git access: the repositories exposed on the git subdomain, the
 * Discord users allowed to open them, and the hashed tokens used by the git CLI.
 *
 * The owner's GitHub token never leaves the server. Clients sign in with
 * Discord, and each CLI token identifies one Discord user; permissions are
 * checked against the live access list on every request.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import type { Config } from './config.ts';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';

export const GIT_SCOPES = ['read', 'write'] as const;
export type GitScope = (typeof GIT_SCOPES)[number];

export type GitVisibility = 'private' | 'public' | 'unlisted';

export interface GitRepo {
  id: string;
  owner: string;
  name: string;
  defaultBranch: string;
  description: string;
  /** GitHub's own visibility; does not control access on the git subdomain. */
  private: boolean;
  /**
   * Subdomain visibility: public repos are listed and readable by anyone;
   * unlisted repos are readable by anyone with the link but are not listed.
   */
  visibility: GitVisibility;
  createdAt: string;
}

export interface GitAccessEntry {
  id: string;
  repoId: string;
  discordId: string;
  label: string;
  scope: GitScope;
  createdAt: string;
}

export interface GitTokenEntry {
  discordId: string;
  hash: string;
  hint: string;
  createdAt: string;
}

export interface GitData {
  repos: GitRepo[];
  access: GitAccessEntry[];
  tokens: GitTokenEntry[];
}

const stores = new Map<string, JsonStore<GitData>>();

const defaults = (): GitData => ({ repos: [], access: [], tokens: [] });

function normalize(stored: Partial<GitData>): GitData {
  const base = defaults();
  const repos = Array.isArray(stored.repos)
    ? stored.repos
        .filter(
          (entry): entry is GitRepo =>
            Boolean(entry) &&
            typeof entry.id === 'string' &&
            typeof entry.owner === 'string' &&
            typeof entry.name === 'string',
        )
        .map((entry) => ({
          ...entry,
          visibility: (entry.visibility === 'public' ||
          entry.visibility === 'unlisted'
            ? entry.visibility
            : 'private') as GitVisibility,
        }))
    : base.repos;
  const access = Array.isArray(stored.access)
    ? stored.access.filter(
        (entry): entry is GitAccessEntry =>
          Boolean(entry) &&
          typeof entry.id === 'string' &&
          typeof entry.repoId === 'string' &&
          typeof entry.discordId === 'string',
      )
    : [];
  const tokens = Array.isArray(stored.tokens)
    ? stored.tokens.filter(
        (entry): entry is GitTokenEntry =>
          Boolean(entry) &&
          typeof entry.discordId === 'string' &&
          typeof entry.hash === 'string',
      )
    : [];
  return { repos, access, tokens };
}

function storeFor(config: Config): JsonStore<GitData> {
  let store = stores.get(config.dataDir);
  if (!store) {
    store = new JsonStore<GitData>(
      path.join(config.dataDir, 'git.json'),
      defaults(),
    );
    stores.set(config.dataDir, store);
  }
  return store;
}

export async function readGitData(config: Config): Promise<GitData> {
  return normalize(await storeFor(config).read());
}

async function updateGitData(
  config: Config,
  change: (current: GitData) => GitData,
): Promise<GitData> {
  const store = storeFor(config);
  return normalize(await store.update((current) => change(normalize(current))));
}

const text = (
  value: unknown,
  field: string,
  max: number,
  required = false,
): string => {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${field} is required`);
    return '';
  }
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field} must be a string`);
  }
  const result = value.trim();
  if (required && !result) throw new HttpError(400, `${field} is required`);
  if (result.length > max) {
    throw new HttpError(400, `${field} is longer than ${max} characters`);
  }
  return result;
};

export const GIT_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const GIT_REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export function parseRepoFullName(value: unknown): {
  owner: string;
  name: string;
} {
  const full = text(value, 'Repository', 140, true);
  const parts = full.split('/');
  if (parts.length !== 2) {
    throw new HttpError(400, 'Use the form owner/repo');
  }
  const owner = (parts[0] ?? '').trim();
  const name = (parts[1] ?? '').trim();
  if (!GIT_OWNER_PATTERN.test(owner)) {
    throw new HttpError(400, 'That is not a GitHub account name');
  }
  if (
    !GIT_REPO_PATTERN.test(name) ||
    name === '.' ||
    name === '..' ||
    name.endsWith('.git')
  ) {
    throw new HttpError(400, 'That is not a GitHub repository name');
  }
  return { owner, name };
}

export function gitScope(
  value: unknown,
  fallback: GitScope = 'read',
): GitScope {
  if (value === undefined || value === null) return fallback;
  if (value === 'read' || value === 'write') return value;
  throw new HttpError(400, 'scope must be read or write');
}

export function gitVisibility(
  value: unknown,
  fallback: GitVisibility = 'private',
): GitVisibility {
  if (value === undefined || value === null) return fallback;
  if (value === 'private' || value === 'public' || value === 'unlisted') {
    return value;
  }
  throw new HttpError(400, 'visibility must be private, public or unlisted');
}

export function isGitRepoPublic(repo: GitRepo): boolean {
  return repo.visibility === 'public';
}

/** Public and unlisted repos can be read and cloned without sign-in. */
export function isGitRepoOpen(repo: GitRepo): boolean {
  return repo.visibility !== 'private';
}

export function isGitOwner(discordId: string): boolean {
  const ownerId = process.env.ADMIN_DISCORD_ID?.trim() ?? '';
  return Boolean(ownerId) && discordId === ownerId;
}

export function findGitRepo(data: GitData, id: string): GitRepo | null {
  return data.repos.find((repo) => repo.id === id) ?? null;
}

export function findGitRepoByName(
  data: GitData,
  owner: string,
  name: string,
): GitRepo | null {
  const wanted = `${owner}/${name}`.toLowerCase();
  return (
    data.repos.find(
      (repo) => `${repo.owner}/${repo.name}`.toLowerCase() === wanted,
    ) ?? null
  );
}

export function accessForRepo(data: GitData, repoId: string): GitAccessEntry[] {
  return data.access.filter((entry) => entry.repoId === repoId);
}

export function grantsForDiscord(
  data: GitData,
  discordId: string,
): GitAccessEntry[] {
  return data.access.filter((entry) => entry.discordId === discordId);
}

/** Effective scope for one user on one repository, or null with no access. */
export function effectiveGitScope(
  data: GitData,
  discordId: string,
  repoId: string,
): GitScope | null {
  if (isGitOwner(discordId)) {
    return data.repos.some((repo) => repo.id === repoId) ? 'write' : null;
  }
  const entry = data.access.find(
    (item) => item.repoId === repoId && item.discordId === discordId,
  );
  return entry?.scope ?? null;
}

export async function addGitRepo(
  config: Config,
  input: {
    owner: string;
    name: string;
    defaultBranch: string;
    description: string;
    private: boolean;
    visibility?: unknown;
  },
): Promise<GitRepo> {
  let created: GitRepo | null = null;
  await updateGitData(config, (current) => {
    if (findGitRepoByName(current, input.owner, input.name)) {
      throw new HttpError(409, 'That repository is already a commission repo');
    }
    const repo: GitRepo = {
      id: `gr_${randomBytes(5).toString('hex')}`,
      owner: input.owner,
      name: input.name,
      defaultBranch: input.defaultBranch || 'main',
      description: input.description,
      private: Boolean(input.private),
      visibility: gitVisibility(input.visibility, 'private'),
      createdAt: new Date().toISOString(),
    };
    created = repo;
    return { ...current, repos: [...current.repos, repo] };
  });
  if (!created) throw new HttpError(500, 'Repository could not be stored');
  return created;
}

export async function updateGitRepo(
  config: Config,
  id: string,
  input: { visibility?: unknown },
): Promise<GitRepo> {
  let updated: GitRepo | null = null;
  await updateGitData(config, (current) => {
    const existing = findGitRepo(current, id);
    if (!existing) {
      throw new HttpError(404, 'Commission repository not found');
    }
    const next: GitRepo = {
      ...existing,
      visibility: gitVisibility(input.visibility, existing.visibility),
    };
    updated = next;
    return {
      ...current,
      repos: current.repos.map((repo) => (repo.id === id ? next : repo)),
    };
  });
  if (!updated) throw new HttpError(404, 'Commission repository not found');
  return updated;
}

export async function removeGitRepo(config: Config, id: string): Promise<void> {
  await updateGitData(config, (current) => {
    if (!findGitRepo(current, id)) {
      throw new HttpError(404, 'Commission repository not found');
    }
    return {
      ...current,
      repos: current.repos.filter((repo) => repo.id !== id),
      access: current.access.filter((entry) => entry.repoId !== id),
    };
  });
}

export async function addGitAccess(
  config: Config,
  input: Record<string, unknown>,
): Promise<GitAccessEntry> {
  const repoId = text(input.repoId, 'Repository', 60, true);
  const discordId = text(input.discordId, 'Discord ID', 25, true);
  if (!/^\d{5,25}$/.test(discordId)) {
    throw new HttpError(400, 'A Discord ID is a number, copied from Discord');
  }
  const label = text(input.label, 'Name', 60);
  const scope = gitScope(input.scope, 'read');

  let created: GitAccessEntry | null = null;
  await updateGitData(config, (current) => {
    if (!findGitRepo(current, repoId)) {
      throw new HttpError(404, 'Commission repository not found');
    }
    if (
      current.access.some(
        (entry) => entry.repoId === repoId && entry.discordId === discordId,
      )
    ) {
      throw new HttpError(
        409,
        'That Discord account already has access to this repository',
      );
    }
    const entry: GitAccessEntry = {
      id: `ga_${randomBytes(4).toString('hex')}`,
      repoId,
      discordId,
      label,
      scope,
      createdAt: new Date().toISOString(),
    };
    created = entry;
    return { ...current, access: [...current.access, entry] };
  });
  if (!created) throw new HttpError(500, 'Access could not be stored');
  return created;
}

export async function updateGitAccess(
  config: Config,
  id: string,
  input: Record<string, unknown>,
): Promise<GitAccessEntry> {
  let updated: GitAccessEntry | null = null;
  await updateGitData(config, (current) => {
    const index = current.access.findIndex((entry) => entry.id === id);
    if (index < 0) throw new HttpError(404, 'Access entry not found');
    const existing = current.access[index];
    if (!existing) throw new HttpError(404, 'Access entry not found');
    const next: GitAccessEntry = {
      ...existing,
      scope:
        input.scope === undefined
          ? existing.scope
          : gitScope(input.scope, existing.scope),
      label:
        input.label === undefined
          ? existing.label
          : text(input.label, 'Name', 60),
    };
    const access = [...current.access];
    access[index] = next;
    updated = next;
    return { ...current, access };
  });
  if (!updated) throw new HttpError(404, 'Access entry not found');
  return updated;
}

export async function removeGitAccess(
  config: Config,
  id: string,
): Promise<void> {
  await updateGitData(config, (current) => {
    const access = current.access.filter((entry) => entry.id !== id);
    if (access.length === current.access.length) {
      throw new HttpError(404, 'Access entry not found');
    }
    return { ...current, access };
  });
}

const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const tokenHint = (token: string): string =>
  `${token.slice(0, 10)}…${token.slice(-4)}`;

export interface GitTokenInfo {
  configured: boolean;
  hint: string;
  createdAt: string;
}

export function tokenInfoFor(data: GitData, discordId: string): GitTokenInfo {
  const entry = data.tokens.find((token) => token.discordId === discordId);
  return entry
    ? { configured: true, hint: entry.hint, createdAt: entry.createdAt }
    : { configured: false, hint: '', createdAt: '' };
}

/** Create or rotate the one CLI token for a Discord user. */
export async function saveGitToken(
  config: Config,
  discordId: string,
): Promise<{ token: string; info: GitTokenInfo }> {
  const token = `nyxgt_${randomBytes(24).toString('hex')}`;
  const entry: GitTokenEntry = {
    discordId,
    hash: hashToken(token),
    hint: tokenHint(token),
    createdAt: new Date().toISOString(),
  };
  await updateGitData(config, (current) => ({
    ...current,
    tokens: [
      ...current.tokens.filter((item) => item.discordId !== discordId),
      entry,
    ],
  }));
  return {
    token,
    info: { configured: true, hint: entry.hint, createdAt: entry.createdAt },
  };
}

export async function revokeGitToken(
  config: Config,
  discordId: string,
): Promise<void> {
  await updateGitData(config, (current) => ({
    ...current,
    tokens: current.tokens.filter((item) => item.discordId !== discordId),
  }));
}

/** The Discord id behind a CLI token, or null when it is wrong or revoked. */
export function discordForGitToken(
  data: GitData,
  token: string,
): string | null {
  if (!token) return null;
  const hash = hashToken(token);
  const candidate = Buffer.from(hash, 'hex');
  for (const entry of data.tokens) {
    const stored = Buffer.from(entry.hash, 'hex');
    if (
      stored.length === candidate.length &&
      timingSafeEqual(stored, candidate)
    ) {
      return entry.discordId;
    }
  }
  return null;
}
