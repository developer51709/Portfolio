/**
 * The commission git portal and the Git smart HTTP endpoint.
 *
 * Public repositories can be browsed and cloned by anyone over the git
 * subdomain, even when the GitHub repository is private. Private repositories
 * require Discord sign-in and a grant. Editing and pushes always need a write
 * grant, and CLI requests authenticate with a per-user token minted here, not
 * with the owner's GitHub token.
 */
import type { Config } from '../config.ts';
import { cloudflareConfigured } from '../cloudflare.ts';
import {
  commissionConfigFor,
  hostView,
  keyInfo,
  queueCommand,
  readCommissionData,
  repoForCommissionKey,
  type CommandType,
} from '../commissions.ts';
import {
  domainView,
  refreshDomains,
  removeDomain,
  setupDomain,
  tunnelView,
} from '../hosting.ts';
import {
  buildCookie,
  discordAuthorizeUrl,
  discordConfig,
  exchangeDiscordCode,
  fetchDiscordUser,
  isSameOrigin,
  isSecureRequest,
  OAuthStates,
  parseCookies,
  parseDiscordLoginClient,
  requestOrigin,
  Sessions,
  type AdminUser,
} from '../auth.ts';
import {
  accessForRepo,
  addGitAccess,
  addGitRepo,
  discordForGitToken,
  effectiveGitScope,
  findGitRepo,
  findGitRepoByName,
  gitVisibility,
  grantsForDiscord,
  isGitOwner,
  isGitRepoOpen,
  isGitRepoPublic,
  readGitData,
  removeGitAccess,
  removeGitRepo,
  revokeGitToken,
  saveGitToken,
  tokenInfoFor,
  updateGitAccess,
  updateGitRepo,
  type GitData,
  type GitRepo,
  type GitScope,
} from '../git.ts';
import {
  createEntry,
  createRepo,
  deleteEntry,
  getGithubAccount,
  getRepo,
  githubConfigured,
  listOwnedRepos,
  listReleases,
  listTree,
  normalizeRef,
  normalizeRepoPath,
  proxyGithubGit,
  readFile,
  readRawFile,
  renameEntry,
  writeFile,
  type GithubRepoInfo,
} from '../git-service.ts';
import { rateLimiter } from '../http/rate-limit.ts';
import {
  HttpError,
  json,
  redirect,
  type RouteContext,
} from '../http/response.ts';

const GIT_SESSION_COOKIE = 'nyxen_git';
const GIT_STATE_COOKIE = 'git_oauth_state';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

export interface GitUser extends AdminUser {
  role: 'owner' | 'client';
  label: string;
}

const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

const plain = (
  message: string,
  status = 200,
  headers: Record<string, string> = {},
): Response =>
  new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });

const clearCookie = (context: RouteContext, name: string): string =>
  buildCookie(name, '', {
    maxAgeSeconds: 0,
    secure: isSecureRequest(context),
  });

const hostPatternMatches = (patterns: string[], host: string): boolean =>
  patterns.some((pattern) => {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^.]+');
    return new RegExp(`^${escaped}$`, 'i').test(host);
  });

export interface GitHttpMatch {
  owner: string;
  name: string;
  action: 'info/refs' | 'git-upload-pack' | 'git-receive-pack';
  search: string;
}

export interface GitRoutes {
  session(context: RouteContext): Promise<Response>;
  login(context: RouteContext): Promise<Response>;
  callback(context: RouteContext): Promise<Response>;
  logout(context: RouteContext): Promise<Response>;
  repos(context: RouteContext): Promise<Response>;
  repo(context: RouteContext): Promise<Response>;
  tree(context: RouteContext): Promise<Response>;
  file(context: RouteContext): Promise<Response>;
  raw(context: RouteContext): Promise<Response>;
  releases(context: RouteContext): Promise<Response>;
  readme(context: RouteContext): Promise<Response>;
  hosting(context: RouteContext): Promise<Response>;
  setupDomain(context: RouteContext): Promise<Response>;
  removeDomain(context: RouteContext): Promise<Response>;
  queueHostCommand(context: RouteContext): Promise<Response>;
  saveFile(context: RouteContext): Promise<Response>;
  createEntry(context: RouteContext): Promise<Response>;
  renameEntry(context: RouteContext): Promise<Response>;
  deleteEntry(context: RouteContext): Promise<Response>;
  createToken(context: RouteContext): Promise<Response>;
  revokeToken(context: RouteContext): Promise<Response>;
  adminState(context: RouteContext): Promise<Response>;
  adminAvailableRepos(context: RouteContext): Promise<Response>;
  adminAddRepo(context: RouteContext): Promise<Response>;
  adminUpdateRepo(context: RouteContext): Promise<Response>;
  adminRemoveRepo(context: RouteContext): Promise<Response>;
  adminAddAccess(context: RouteContext): Promise<Response>;
  adminUpdateAccess(context: RouteContext): Promise<Response>;
  adminRemoveAccess(context: RouteContext): Promise<Response>;
  smartHttp(request: Request, match: GitHttpMatch): Promise<Response>;
}

export function createGitRoutes(
  config: Config,
  ownerOf: (context: RouteContext) => Promise<AdminUser | null>,
): GitRoutes {
  const sessions = new Sessions<AdminUser>('git');
  const states = new OAuthStates();
  const loginLimited = rateLimiter(10, 60_000);
  const tokenLimited = rateLimiter(10, 60_000);

  const requireMutation = (context: RouteContext): void => {
    if (!isSameOrigin(context)) {
      throw new HttpError(403, 'Cross-origin request rejected');
    }
  };

  const isGitHost = (host: string): boolean => {
    const hostname = host.toLowerCase();
    if (
      config.gitOrigin &&
      new URL(config.gitOrigin).hostname.toLowerCase() === hostname
    ) {
      return true;
    }
    return hostPatternMatches(config.gitHosts ?? [], hostname);
  };

  /** The git portal is at the subdomain root, or `/git` elsewhere. */
  const gitHome = (context: RouteContext, search = ''): string => {
    const host = new URL(requestOrigin(context)).hostname.toLowerCase();
    const onGitHost =
      isGitHost(host) ||
      (config.gitOrigin
        ? new URL(config.gitOrigin).hostname.toLowerCase() === host
        : false);
    return `${onGitHost ? '/' : '/git'}${search}`;
  };

  /** Base URL for clone links: the subdomain, or this host plus `/git`. */
  const gitBase = (context: RouteContext): string => {
    if (config.gitOrigin) return config.gitOrigin;
    const origin = requestOrigin(context);
    const host = new URL(origin).hostname.toLowerCase();
    return isGitHost(host) || host.startsWith('git.')
      ? origin
      : `${origin}/git`;
  };

  const gitUser = async (context: RouteContext): Promise<GitUser | null> => {
    const owner = await ownerOf(context);
    if (owner) {
      return { ...owner, role: 'owner', label: 'Owner' };
    }
    const cookies = parseCookies(context.request.headers.get('cookie'));
    const sessionId = cookies[GIT_SESSION_COOKIE];
    const session = await sessions.get(sessionId);
    if (!session) return null;

    if (isGitOwner(session.id)) {
      return { ...session, role: 'owner', label: 'Owner' };
    }
    const data = await readGitData(config);
    const grants = grantsForDiscord(data, session.id);
    if (grants.length === 0) {
      await sessions.destroy(sessionId);
      return null;
    }
    return {
      ...session,
      role: 'client',
      label: grants.find((entry) => entry.label)?.label || 'Client',
    };
  };

  const requireGitUser = async (context: RouteContext): Promise<GitUser> => {
    const user = await gitUser(context);
    if (!user) throw new HttpError(401, 'Sign in with Discord first');
    return user;
  };

  const requireOwner = async (context: RouteContext): Promise<AdminUser> => {
    const owner = await ownerOf(context);
    if (!owner) throw new HttpError(401, 'Sign in to the admin console first');
    return owner;
  };

  const requireRepoAccess = async (
    context: RouteContext,
    user: GitUser | null,
    minimum: GitScope = 'read',
  ): Promise<{ data: GitData; repo: GitRepo; scope: GitScope }> => {
    const data = await readGitData(config);
    const repoId = (context.params.id ?? '').trim();
    const repo = findGitRepo(data, repoId);
    if (!repo) throw new HttpError(404, 'Repository not found');

    const userScope = user ? effectiveGitScope(data, user.id, repo.id) : null;
    if (minimum === 'read' && isGitRepoOpen(repo)) {
      return {
        data,
        repo,
        scope: userScope === 'write' ? 'write' : 'read',
      };
    }
    if (!user) throw new HttpError(401, 'Sign in with Discord first');
    if (!userScope) {
      throw new HttpError(403, 'You do not have access to this repository');
    }
    if (minimum === 'write' && userScope !== 'write') {
      throw new HttpError(
        403,
        'You have read access only. Ask the owner for write access.',
      );
    }
    return { data, repo, scope: userScope };
  };

  const cloneUrlFor = (context: RouteContext, repo: GitRepo): string =>
    `${gitBase(context)}/${repo.owner}/${repo.name}.git`;

  return {
    async session(context) {
      const user = await gitUser(context);
      const data = user ? await readGitData(config) : null;
      const token =
        user && data
          ? tokenInfoFor(data, user.id)
          : { configured: false, hint: '', createdAt: '' };
      return noStore({
        authenticated: Boolean(user),
        user,
        configured: {
          discord: Boolean(discordConfig(requestOrigin(context))),
          github: githubConfigured(),
        },
        gitOrigin: gitBase(context),
        token,
      });
    },

    async login(context) {
      if (loginLimited(context)) {
        throw new HttpError(
          429,
          'Too many sign-in attempts, try again shortly',
        );
      }
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/git/callback');
      if (!discord) {
        throw new HttpError(
          503,
          'DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured',
        );
      }
      const state = states.create();
      return redirect(
        discordAuthorizeUrl(
          discord,
          state,
          'none',
          parseDiscordLoginClient(context.url.searchParams.get('client')),
        ),
        [
        buildCookie(GIT_STATE_COOKIE, state, {
          maxAgeSeconds: 600,
          secure: isSecureRequest(context),
        }),
      ]);
    },

    async callback(context) {
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/git/callback');
      if (!discord) throw new HttpError(503, 'Discord login is not configured');

      const params = context.url.searchParams;
      const cookies = parseCookies(context.request.headers.get('cookie'));
      const state = params.get('state');
      if (
        !state ||
        cookies[GIT_STATE_COOKIE] !== state ||
        !states.consume(state)
      ) {
        throw new HttpError(400, 'This sign-in link is invalid or expired');
      }
      if (params.get('error')) {
        return redirect(gitHome(context, '?error=denied'), [
          clearCookie(context, GIT_STATE_COOKIE),
        ]);
      }
      const code = params.get('code');
      if (!code) throw new HttpError(400, 'Discord returned no code');

      const token = await exchangeDiscordCode(discord, code);
      if (!token) throw new HttpError(502, 'Discord sign-in failed');
      const user = await fetchDiscordUser(token);
      if (!user) throw new HttpError(502, 'Could not read the Discord profile');

      const data = await readGitData(config);
      const allowed =
        isGitOwner(user.id) || grantsForDiscord(data, user.id).length > 0;
      if (!allowed) {
        console.warn(
          `git login rejected for Discord id ${user.id} (no commission access)`,
        );
        return redirect(gitHome(context, '?error=not-allowed'), [
          clearCookie(context, GIT_STATE_COOKIE),
        ]);
      }

      const session = await sessions.create({
        id: user.id,
        username: user.username,
        avatar: user.avatar,
      });
      return redirect(gitHome(context), [
        buildCookie(GIT_SESSION_COOKIE, session, {
          maxAgeSeconds: SESSION_SECONDS,
          secure: isSecureRequest(context),
        }),
        clearCookie(context, GIT_STATE_COOKIE),
      ]);
    },

    async logout(context) {
      requireMutation(context);
      const cookies = parseCookies(context.request.headers.get('cookie'));
      await sessions.destroy(cookies[GIT_SESSION_COOKIE]);
      const response = noStore({ ok: true });
      response.headers.append(
        'set-cookie',
        clearCookie(context, GIT_SESSION_COOKIE),
      );
      return response;
    },

    async repos(context) {
      const user = await gitUser(context);
      const data = await readGitData(config);
      const entries: Array<{ repo: GitRepo; scope: GitScope }> = [];
      for (const repo of data.repos) {
        if (user?.role === 'owner') {
          entries.push({ repo, scope: 'write' });
          continue;
        }
        const grant = user
          ? data.access.find(
              (entry) =>
                entry.repoId === repo.id && entry.discordId === user.id,
            )
          : undefined;
        if (grant) {
          entries.push({ repo, scope: grant.scope });
        } else if (isGitRepoPublic(repo)) {
          entries.push({ repo, scope: 'read' });
        }
      }
      return noStore({
        repos: entries.map(({ repo, scope }) => ({
          ...repo,
          scope,
          cloneUrl: cloneUrlFor(context, repo),
        })),
      });
    },

    async repo(context) {
      const user = await gitUser(context);
      const data = await readGitData(config);
      const full = (context.url.searchParams.get('repo') ?? '').trim();
      const parts = full.split('/');
      if (parts.length !== 2) {
        throw new HttpError(400, 'Use the form owner/repo');
      }
      const owner = (parts[0] ?? '').trim();
      const name = (parts[1] ?? '').trim();
      const repo = findGitRepoByName(data, owner, name);
      if (!repo) throw new HttpError(404, 'Repository not found');

      const userScope = user ? effectiveGitScope(data, user.id, repo.id) : null;
      const open = isGitRepoOpen(repo);
      if (!open && !userScope) {
        if (!user) throw new HttpError(401, 'Sign in with Discord first');
        throw new HttpError(403, 'You do not have access to this repository');
      }
      const scope: GitScope = userScope === 'write' ? 'write' : 'read';
      return noStore({
        repo: {
          ...repo,
          scope,
          cloneUrl: cloneUrlFor(context, repo),
        },
      });
    },

    async tree(context) {
      const user = await gitUser(context);
      const { repo } = await requireRepoAccess(context, user);
      const path = normalizeRepoPath(context.url.searchParams.get('path'));
      const ref = normalizeRef(
        context.url.searchParams.get('ref'),
        repo.defaultBranch,
      );
      const entries = await listTree(repo.owner, repo.name, path, ref);
      return noStore({ repoId: repo.id, path, ref, entries });
    },

    async file(context) {
      const user = await gitUser(context);
      const { repo } = await requireRepoAccess(context, user);
      const path = normalizeRepoPath(context.url.searchParams.get('path'));
      if (!path) throw new HttpError(400, 'path is required');
      const ref = normalizeRef(
        context.url.searchParams.get('ref'),
        repo.defaultBranch,
      );
      const file = await readFile(repo.owner, repo.name, path, ref);
      return noStore({ repoId: repo.id, ref, ...file });
    },

    async raw(context) {
      const user = await gitUser(context);
      const { repo } = await requireRepoAccess(context, user);
      const path = normalizeRepoPath(context.url.searchParams.get('path'));
      if (!path) throw new HttpError(400, 'path is required');
      const ref = normalizeRef(
        context.url.searchParams.get('ref'),
        repo.defaultBranch,
      );
      return readRawFile(repo.owner, repo.name, path, ref);
    },

    async releases(context) {
      const user = await gitUser(context);
      const { repo } = await requireRepoAccess(context, user);
      const releases = await listReleases(repo.owner, repo.name);
      return noStore({ repoId: repo.id, releases });
    },

    async readme(context) {
      const user = await gitUser(context);
      const { repo } = await requireRepoAccess(context, user);
      try {
        const entries = await listTree(
          repo.owner,
          repo.name,
          '',
          repo.defaultBranch,
        );
        const entry = entries.find(
          (item) =>
            item.type === 'file' &&
            /^readme(?:\.(?:md|markdown|mdown|mkd|mdwn|mdx|txt))?$/i.test(
              item.name,
            ),
        );
        if (!entry) return noStore({ repoId: repo.id, path: '', content: '' });
        const file = await readFile(
          repo.owner,
          repo.name,
          entry.path,
          repo.defaultBranch,
        );
        return noStore({
          repoId: repo.id,
          path: file.path,
          content: file.content ?? '',
        });
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) {
          return noStore({ repoId: repo.id, path: '', content: '' });
        }
        throw error;
      }
    },

    async hosting(context) {
      const user = await gitUser(context);
      if (!user) throw new HttpError(401, 'Sign in with Discord first');
      const { repo, scope } = await requireRepoAccess(context, user, 'read');
      if (cloudflareConfigured()) {
        try {
          await refreshDomains(config, repo.id);
        } catch {
          // Listing the repo still works when Cloudflare is slow.
        }
      }
      const cfg = await commissionConfigFor(config, repo.id);
      const data = await readCommissionData(config);
      const owner = user.role === 'owner';
      const base = config.publicUrl ?? requestOrigin(context);
      return noStore({
        repoId: repo.id,
        scope,
        canManage: scope === 'write',
        owner,
        cloudflare: { configured: cloudflareConfigured() },
        runtime: {
          runCommand: cfg.runCommand,
          installCommand: cfg.installCommand,
          port: cfg.port,
          autoStart: cfg.autoStart,
        },
        service: cfg.service,
        env: cfg.env.map((entry) => ({
          id: entry.id,
          key: entry.key,
          secret: entry.secret,
          updatedAt: entry.updatedAt,
          ...(owner ? { value: entry.value } : {}),
        })),
        key: keyInfo(cfg),
        tunnel: tunnelView(cfg),
        domains: cfg.domains.map(domainView),
        hosts: data.hosts
          .filter((host) => host.repoId === repo.id)
          .map(hostView),
        commands:
          scope === 'write'
            ? data.commands
                .filter((command) => command.repoId === repo.id)
                .slice(0, 12)
            : [],
        cli: {
          install: `${base}/cli/install`,
          nyx: `${base}/cli/nyx`,
        },
      });
    },

    async setupDomain(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo } = await requireRepoAccess(context, user, 'write');
      const result = await setupDomain(
        config,
        repo,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({
        pending: result.pending,
        domain: domainView(result.domain),
        nameservers: result.nameservers,
        message: result.message,
      });
    },

    async removeDomain(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo } = await requireRepoAccess(context, user, 'write');
      const cfg = await removeDomain(
        config,
        repo.id,
        (context.params.domainId ?? '').trim(),
      );
      return noStore({ ok: true, domains: cfg.domains.map(domainView) });
    },

    async queueHostCommand(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo } = await requireRepoAccess(context, user, 'write');
      const body = (context.body ?? {}) as Record<string, unknown>;
      const type = String(body.type ?? '') as CommandType;
      const allowed: CommandType[] = [
        'update',
        'restart',
        'start',
        'stop',
        'run',
      ];
      if (!allowed.includes(type)) {
        throw new HttpError(
          400,
          'type must be update, restart, start, stop or run',
        );
      }
      let args: string[] = [];
      let summary = `Client ${type}`;
      if (type === 'run') {
        const command =
          typeof body.command === 'string' ? body.command.trim() : '';
        if (!command) throw new HttpError(400, 'command is required for run');
        args = [command];
        summary = `Run: ${command.slice(0, 80)}`;
      }
      const hostId =
        typeof body.hostId === 'string' && body.hostId.trim()
          ? body.hostId.trim()
          : undefined;
      const commands = await queueCommand(config, repo.id, {
        hostId,
        type,
        args,
        summary,
      });
      return noStore(
        {
          ok: true,
          commands: commands.map((command) => ({
            id: command.id,
            hostId: command.hostId,
            type: command.type,
            status: command.status,
          })),
        },
        201,
      );
    },

    async saveFile(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo, scope } = await requireRepoAccess(context, user, 'write');
      if (scope !== 'write') {
        throw new HttpError(403, 'You have read access only');
      }
      const body = (context.body ?? {}) as Record<string, unknown>;
      const filePath = normalizeRepoPath(body.path);
      if (!filePath) throw new HttpError(400, 'path is required');
      if (typeof body.content !== 'string') {
        throw new HttpError(400, 'content must be a string');
      }
      if (Buffer.byteLength(body.content, 'utf8') > 1_000_000) {
        throw new HttpError(
          413,
          'GitHub only allows files up to 1 MB through the web editor. Use git for larger files.',
        );
      }
      const message =
        typeof body.message === 'string' && body.message.trim()
          ? body.message.trim().slice(0, 200)
          : `Update ${filePath}`;
      const sha =
        typeof body.sha === 'string' && body.sha.trim()
          ? body.sha.trim()
          : undefined;
      const branch = normalizeRef(body.branch, repo.defaultBranch);
      const result = await writeFile(repo.owner, repo.name, {
        path: filePath,
        content: body.content,
        message,
        sha,
        branch,
      });
      return noStore({ ok: true, ...result });
    },

    async createEntry(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo } = await requireRepoAccess(context, user, 'write');
      const body = (context.body ?? {}) as Record<string, unknown>;
      const type =
        body.type === 'dir' ? 'dir' : body.type === 'file' ? 'file' : null;
      if (!type) {
        throw new HttpError(400, 'type must be file or dir');
      }
      const path = normalizeRepoPath(body.path);
      if (!path) throw new HttpError(400, 'path is required');
      const branch = normalizeRef(body.branch, repo.defaultBranch);
      const result = await createEntry(repo.owner, repo.name, {
        path,
        type,
        branch,
      });
      return noStore({ ok: true, ...result }, 201);
    },

    async renameEntry(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo } = await requireRepoAccess(context, user, 'write');
      const body = (context.body ?? {}) as Record<string, unknown>;
      const path = normalizeRepoPath(body.path);
      const newPath = normalizeRepoPath(body.newPath);
      if (!path || !newPath) {
        throw new HttpError(400, 'path and newPath are required');
      }
      const branch = normalizeRef(body.branch, repo.defaultBranch);
      const message =
        typeof body.message === 'string' ? body.message.trim() : '';
      const result = await renameEntry(repo.owner, repo.name, {
        path,
        newPath,
        branch,
        message,
      });
      return noStore({ ok: true, ...result });
    },

    async deleteEntry(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      const { repo } = await requireRepoAccess(context, user, 'write');
      const path = normalizeRepoPath(context.url.searchParams.get('path'));
      if (!path) throw new HttpError(400, 'path is required');
      const branch = normalizeRef(
        context.url.searchParams.get('branch'),
        repo.defaultBranch,
      );
      const result = await deleteEntry(repo.owner, repo.name, {
        path,
        branch,
      });
      return noStore({ ok: true, ...result });
    },

    async createToken(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      if (tokenLimited(context)) {
        throw new HttpError(429, 'Too many token requests, wait a minute');
      }
      const { token, info } = await saveGitToken(config, user.id);
      return noStore({ token, hint: info.hint, username: user.id }, 201);
    },

    async revokeToken(context) {
      const user = await requireGitUser(context);
      requireMutation(context);
      await revokeGitToken(config, user.id);
      return noStore({ ok: true });
    },

    async adminState(context) {
      await requireOwner(context);
      const data = await readGitData(config);
      let account: { login: string; name: string; avatar: string } | null =
        null;
      let githubError = '';
      if (githubConfigured()) {
        try {
          account = await getGithubAccount();
        } catch (error) {
          githubError =
            error instanceof Error ? error.message : 'Could not reach GitHub';
        }
      }
      const origin = requestOrigin(context);
      const base = config.publicUrl ?? origin;
      const gitUrl = config.gitOrigin ?? `${base}/git`;
      return noStore({
        configured: { github: githubConfigured() },
        account,
        error: githubError,
        gitUrl,
        repos: data.repos.map((repo) => ({
          ...repo,
          access: accessForRepo(data, repo.id),
        })),
      });
    },

    async adminAvailableRepos(context) {
      await requireOwner(context);
      if (!githubConfigured()) {
        throw new HttpError(503, 'GITHUB_TOKEN is not configured');
      }
      const account = await getGithubAccount();
      const repos = await listOwnedRepos();
      return noStore({ account, repos });
    },

    async adminAddRepo(context) {
      await requireOwner(context);
      requireMutation(context);
      if (!githubConfigured()) {
        throw new HttpError(503, 'GITHUB_TOKEN is not configured');
      }
      const body = (context.body ?? {}) as Record<string, unknown>;
      const account = await getGithubAccount();
      let info: GithubRepoInfo;
      if (body.create === true) {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const description =
          typeof body.description === 'string'
            ? body.description.trim().slice(0, 200)
            : '';
        info = await createRepo({
          name,
          private: body.private !== false,
          description,
        });
      } else {
        const fullName = typeof body.repo === 'string' ? body.repo.trim() : '';
        const parts = fullName.split('/');
        if (parts.length !== 2) {
          throw new HttpError(400, 'Use the form owner/repo');
        }
        const owner = (parts[0] ?? '').trim();
        const name = (parts[1] ?? '').trim();
        info = await getRepo(owner, name);
        if (info.owner.toLowerCase() !== account.login.toLowerCase()) {
          throw new HttpError(
            400,
            `Only repositories in the ${account.login} account can be commission repos`,
          );
        }
      }
      const repo = await addGitRepo(config, {
        owner: info.owner,
        name: info.name,
        defaultBranch: info.defaultBranch,
        description: info.description,
        private: info.private,
        visibility: gitVisibility(body.visibility, 'private'),
      });
      return noStore({ repo: { ...repo, access: [] } }, 201);
    },

    async adminUpdateRepo(context) {
      await requireOwner(context);
      requireMutation(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const repo = await updateGitRepo(
        config,
        (context.params.id ?? '').trim(),
        { visibility: body.visibility },
      );
      const data = await readGitData(config);
      return noStore({
        repo: { ...repo, access: accessForRepo(data, repo.id) },
      });
    },

    async adminRemoveRepo(context) {
      await requireOwner(context);
      requireMutation(context);
      await removeGitRepo(config, (context.params.id ?? '').trim());
      return noStore({ ok: true });
    },

    async adminAddAccess(context) {
      await requireOwner(context);
      requireMutation(context);
      const access = await addGitAccess(
        config,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ access }, 201);
    },

    async adminUpdateAccess(context) {
      await requireOwner(context);
      requireMutation(context);
      const access = await updateGitAccess(
        config,
        (context.params.id ?? '').trim(),
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ access });
    },

    async adminRemoveAccess(context) {
      await requireOwner(context);
      requireMutation(context);
      await removeGitAccess(config, (context.params.id ?? '').trim());
      return noStore({ ok: true });
    },

    async smartHttp(request, match) {
      const method = request.method.toUpperCase();
      if (match.action === 'info/refs') {
        if (method !== 'GET' && method !== 'HEAD') {
          return plain('Method not allowed', 405, { allow: 'GET, HEAD' });
        }
      } else if (method !== 'POST') {
        return plain('Method not allowed', 405, { allow: 'POST' });
      }

      let needed: GitScope = 'read';
      if (match.action === 'git-receive-pack') {
        needed = 'write';
      } else if (match.action === 'info/refs') {
        const service = new URLSearchParams(match.search).get('service');
        if (service === 'git-receive-pack') {
          needed = 'write';
        } else if (service !== 'git-upload-pack') {
          return plain('Unsupported git service', 403);
        }
      }

      const auth = request.headers.get('authorization') ?? '';
      const basic = /^Basic\s+(.+)$/i.exec(auth);
      let password = '';
      if (basic) {
        try {
          const decoded = Buffer.from(basic[1] ?? '', 'base64').toString(
            'utf8',
          );
          const separator = decoded.indexOf(':');
          if (separator >= 0) password = decoded.slice(separator + 1);
        } catch {
          password = '';
        }
      }
      const data = await readGitData(config);
      const repo = findGitRepoByName(data, match.owner, match.name);
      const relay = async (): Promise<Response> => {
        if (!repo) return plain('Repository not found', 404);
        try {
          return await proxyGithubGit(
            config,
            repo.owner,
            repo.name,
            match.action,
            match.search,
            request,
          );
        } catch (error) {
          if (error instanceof HttpError) {
            return plain(error.message, error.status);
          }
          return plain('Could not reach GitHub git', 502);
        }
      };

      // Public and unlisted repositories allow anonymous reads and clones.
      // Pushes still need a valid token with write access.
      if (needed === 'read' && repo && isGitRepoOpen(repo)) {
        return relay();
      }

      const discordId = basic ? discordForGitToken(data, password) : null;
      // Commission keys work as the git password too, with full repo access,
      // so the nyx CLI can clone and update without a Discord login.
      const commissionRepoId =
        basic && !discordId
          ? await repoForCommissionKey(config, password)
          : null;
      if (!discordId && !commissionRepoId) {
        return plain(
          basic ? 'Invalid git access token' : 'Authentication required',
          401,
          { 'www-authenticate': 'Basic realm="Nyxen Git", charset="UTF-8"' },
        );
      }
      if (!repo) return plain('Repository not found', 404);
      const scope =
        commissionRepoId === repo.id
          ? 'write'
          : discordId
            ? effectiveGitScope(data, discordId, repo.id)
            : null;
      if (!scope) {
        return plain('You do not have access to this repository', 403);
      }
      if (needed === 'write' && scope !== 'write') {
        return plain(
          'Write access is required to push to this repository',
          403,
        );
      }
      return relay();
    },
  };
}
