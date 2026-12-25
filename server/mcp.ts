/**
 * The custom MCP server exposed on the `mcp` subdomain, plus its bearer token.
 *
 * AI agents connect with the bearer token from admin → MCP server. The tools
 * cover docs, commission repositories, files and releases, environment
 * variables and commission keys, hosts (logs and remote commands), custom
 * domains and Cloudflare tunnels, and payment invoices.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import type { Config } from './config.ts';
import { cloudflareConfigured, cloudflareStatus } from './cloudflare.ts';
import {
  commissionConfigFor,
  commandForRepo,
  COMMAND_TYPES,
  HOSTING_MODES,
  hostView,
  keyInfo,
  queueCommand,
  readCommissionData,
  removeCommissionEnv,
  rotateCommissionKey,
  setCommissionEnv,
  updateCommissionConfig,
  type CommandType,
} from './commissions.ts';
import {
  detectProjectService,
  type DetectedProjectService,
} from './project-service.ts';
import { listDocs, readDoc } from './docs.ts';
import {
  addGitRepo,
  findGitRepo,
  findGitRepoByName,
  gitVisibility,
  readGitData,
  removeGitRepo,
  updateGitRepo,
  type GitRepo,
} from './git.ts';
import {
  createEntry,
  createRelease,
  createRepo,
  deleteEntry,
  deleteGithubRepo,
  getRepo,
  githubConfigured,
  listReleases,
  listTree,
  normalizeRef,
  normalizeRepoPath,
  readFile,
  writeFile,
} from './git-service.ts';
import {
  domainView,
  hostLogs,
  refreshDomains,
  removeDomain,
  setupDomain,
  tunnelView,
} from './hosting.ts';
import { HttpError } from './http/response.ts';
import {
  createInvoice,
  deleteInvoice,
  findInvoice,
  listInvoices,
  updateInvoice,
} from './invoices.ts';
import { createOxaPayment } from './services/oxapay.ts';
import { JsonStore } from './store.ts';

// ---------------------------------------------------------------------------
// Bearer token
// ---------------------------------------------------------------------------

interface McpAuthData {
  tokenHash: string;
  hint: string;
  createdAt: string;
}

const authStores = new Map<string, JsonStore<McpAuthData>>();
const emptyAuth: McpAuthData = { tokenHash: '', hint: '', createdAt: '' };

function authStoreFor(config: Config): JsonStore<McpAuthData> {
  let store = authStores.get(config.dataDir);
  if (!store) {
    store = new JsonStore<McpAuthData>(
      path.join(config.dataDir, 'mcp-auth.json'),
      emptyAuth,
    );
    authStores.set(config.dataDir, store);
  }
  return store;
}

const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export interface McpAuthState {
  configured: boolean;
  hint: string;
  createdAt: string;
}

export async function mcpAuthState(config: Config): Promise<McpAuthState> {
  const stored = await authStoreFor(config).read();
  return {
    configured: Boolean(stored.tokenHash),
    hint: stored.hint ?? '',
    createdAt: stored.createdAt ?? '',
  };
}

export async function rotateMcpToken(
  config: Config,
): Promise<{ token: string; state: McpAuthState }> {
  const token = `nyxm_${randomBytes(28).toString('hex')}`;
  const data: McpAuthData = {
    tokenHash: hashToken(token),
    hint: `${token.slice(0, 12)}…${token.slice(-4)}`,
    createdAt: new Date().toISOString(),
  };
  await authStoreFor(config).write(data);
  return {
    token,
    state: { configured: true, hint: data.hint, createdAt: data.createdAt },
  };
}

export async function revokeMcpToken(config: Config): Promise<void> {
  await authStoreFor(config).write({ ...emptyAuth });
}

async function tokenValid(config: Config, token: string): Promise<boolean> {
  if (!token) return false;
  const stored = await authStoreFor(config).read();
  if (!stored.tokenHash) return false;
  const candidate = Buffer.from(hashToken(token), 'hex');
  const expected = Buffer.from(stored.tokenHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

export function mcpUrl(config: Config): { origin: string; endpoint: string } {
  if (config.mcpOrigin) {
    return {
      origin: config.mcpOrigin,
      endpoint: `${config.mcpOrigin}/mcp`,
    };
  }
  if (config.publicUrl) {
    try {
      const url = new URL(config.publicUrl);
      const host = url.hostname.replace(
        /^(www|git|email|stream|twitch)\./i,
        '',
      );
      const origin = `${url.protocol}//mcp.${host}`;
      return { origin, endpoint: `${origin}/mcp` };
    } catch {
      // fall through
    }
  }
  return { origin: '', endpoint: '/mcp' };
}

// ---------------------------------------------------------------------------
// Tool helpers
// ---------------------------------------------------------------------------

const str = (
  args: Record<string, unknown>,
  key: string,
  required = true,
): string => {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) {
    if (required) throw new HttpError(400, `${key} is required`);
    return '';
  }
  return value.trim();
};

const optStr = (args: Record<string, unknown>, key: string): string =>
  typeof args[key] === 'string' ? (args[key] as string).trim() : '';

const boolArg = (
  args: Record<string, unknown>,
  key: string,
  fallback = false,
): boolean =>
  typeof args[key] === 'boolean' ? (args[key] as boolean) : fallback;

async function resolveRepo(config: Config, ref: string): Promise<GitRepo> {
  const data = await readGitData(config);
  const lower = ref.toLowerCase();
  const repo =
    data.repos.find(
      (entry) =>
        entry.id === ref ||
        `${entry.owner}/${entry.name}`.toLowerCase() === lower,
    ) ?? null;
  if (!repo)
    throw new HttpError(404, `Commission repository not found: ${ref}`);
  return repo;
}

function gitBase(config: Config): string {
  if (config.gitOrigin) return config.gitOrigin;
  if (config.publicUrl) return `${config.publicUrl}/git`;
  return '/git';
}

function cloneUrlFor(
  config: Config,
  repo: { owner: string; name: string },
): string {
  return `${gitBase(config)}/${repo.owner}/${repo.name}.git`;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

const EMPTY_SCHEMA = {
  type: 'object',
  properties: {},
  additionalProperties: false,
};

function schema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  };
}

const REPO_ID = {
  type: 'string',
  description: 'Commission repository id (gr_...), or owner/name.',
};

function buildTools(config: Config): ToolDefinition[] {
  return [
    {
      name: 'docs_list',
      description:
        'List the built-in documentation guides (nyx CLI, commissions, systemd service hosting, domains, MCP, git). Read one with docs_read before using other tools.',
      inputSchema: EMPTY_SCHEMA,
      handler: async () => ({ docs: listDocs() }),
    },
    {
      name: 'docs_read',
      description: 'Read one built-in documentation guide by slug.',
      inputSchema: schema({ slug: { type: 'string' } }, ['slug']),
      handler: async (args) => {
        const doc = readDoc(str(args, 'slug'));
        if (!doc)
          throw new HttpError(404, 'Unknown docs slug. Call docs_list first.');
        return doc;
      },
    },
    {
      name: 'git_list_repos',
      description:
        'List commission repositories with visibility, clone URL, runtime settings, host counts and connected domains.',
      inputSchema: EMPTY_SCHEMA,
      handler: async () => {
        const git = await readGitData(config);
        const data = await readCommissionData(config);
        return {
          repos: git.repos.map((repo) => {
            const cfg =
              data.configs.find((entry) => entry.repoId === repo.id) ?? null;
            const hosts = data.hosts.filter((host) => host.repoId === repo.id);
            return {
              ...repo,
              cloneUrl: cloneUrlFor(config, repo),
              runtime: cfg
                ? {
                    runCommand: cfg.runCommand,
                    installCommand: cfg.installCommand,
                    port: cfg.port,
                    autoStart: cfg.autoStart,
                  }
                : null,
              service: cfg?.service ?? null,
              envKeys: cfg?.env.map((entry) => entry.key) ?? [],
              keyConfigured: Boolean(cfg?.key),
              hosts: hosts.length,
              hostsOnline: hosts.filter((host) => hostView(host).online).length,
              domains: cfg?.domains.map(domainView) ?? [],
              tunnelConfigured: Boolean(cfg?.tunnel),
            };
          }),
        };
      },
    },
    {
      name: 'git_create_repo',
      description:
        'Create a new GitHub repository in the owner account and add it as a commission repository.',
      inputSchema: schema(
        {
          name: { type: 'string', description: 'Repository name.' },
          description: { type: 'string' },
          private: {
            type: 'boolean',
            description: 'GitHub private repository (default true).',
          },
          visibility: {
            type: 'string',
            enum: ['private', 'public', 'unlisted'],
            description:
              'Visibility on the git subdomain: private, public (listed), or unlisted (anyone with the link, not listed). Default private.',
          },
        },
        ['name'],
      ),
      handler: async (args) => {
        if (!githubConfigured()) {
          throw new HttpError(
            503,
            'GITHUB_TOKEN is not configured on the server',
          );
        }
        const info = await createRepo({
          name: str(args, 'name'),
          description: optStr(args, 'description').slice(0, 200),
          private: boolArg(args, 'private', true),
        });
        const repo = await addGitRepo(config, {
          owner: info.owner,
          name: info.name,
          defaultBranch: info.defaultBranch,
          description: info.description,
          private: info.private,
          visibility: gitVisibility(args.visibility, 'private'),
        });
        return {
          repo,
          cloneUrl: cloneUrlFor(config, repo),
          nextSteps: [
            'Call commission_configure_service to use the repo systemd service setup script and custom CLI, or commission_update for plain command hosting.',
            'Call commission_set_env for each environment variable.',
            'Call commission_rotate_key and give the key to the client for `nyx setup`.',
          ],
        };
      },
    },
    {
      name: 'git_update_repo',
      description:
        'Change a commission repository visibility on the git subdomain (private, public listed, or unlisted link-only).',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          visibility: {
            type: 'string',
            enum: ['private', 'public', 'unlisted'],
          },
        },
        ['repoId', 'visibility'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const updated = await updateGitRepo(config, repo.id, {
          visibility: args.visibility,
        });
        return { repo: updated };
      },
    },
    {
      name: 'git_remove_repo',
      description:
        'Remove a repository from the commission portal. Set deleteFromGithub=true with confirm="DELETE" to also delete the GitHub repository.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          deleteFromGithub: { type: 'boolean' },
          confirm: {
            type: 'string',
            description: 'Must be DELETE to delete on GitHub.',
          },
        },
        ['repoId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const deleteRemote = boolArg(args, 'deleteFromGithub');
        if (deleteRemote && optStr(args, 'confirm') !== 'DELETE') {
          throw new HttpError(
            400,
            'To delete the GitHub repository too, pass confirm="DELETE".',
          );
        }
        await removeGitRepo(config, repo.id);
        if (deleteRemote) await deleteGithubRepo(repo.owner, repo.name);
        return {
          ok: true,
          removed: `${repo.owner}/${repo.name}`,
          deletedFromGithub: deleteRemote,
        };
      },
    },
    {
      name: 'git_list_files',
      description: 'List files and folders in a commission repository.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          path: { type: 'string', description: 'Folder path, empty for root.' },
          ref: {
            type: 'string',
            description: 'Branch or ref, default branch when empty.',
          },
        },
        ['repoId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const folder = normalizeRepoPath(args.path);
        const ref = normalizeRef(args.ref, repo.defaultBranch);
        const entries = await listTree(repo.owner, repo.name, folder, ref);
        return { repoId: repo.id, path: folder, ref, entries };
      },
    },
    {
      name: 'git_read_file',
      description: 'Read a text file from a commission repository.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          path: { type: 'string' },
          ref: { type: 'string' },
        },
        ['repoId', 'path'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const filePath = normalizeRepoPath(args.path);
        if (!filePath) throw new HttpError(400, 'path is required');
        const ref = normalizeRef(args.ref, repo.defaultBranch);
        const file = await readFile(repo.owner, repo.name, filePath, ref);
        return { repoId: repo.id, ref, ...file };
      },
    },
    {
      name: 'git_write_file',
      description:
        'Create or update a file in a commission repository with a commit on the default branch (or the given branch).',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          path: { type: 'string' },
          content: { type: 'string' },
          message: { type: 'string' },
          branch: { type: 'string' },
          sha: {
            type: 'string',
            description: 'Current blob sha when updating an existing file.',
          },
        },
        ['repoId', 'path', 'content'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const filePath = normalizeRepoPath(args.path);
        if (!filePath) throw new HttpError(400, 'path is required');
        if (typeof args.content !== 'string') {
          throw new HttpError(400, 'content must be a string');
        }
        if (Buffer.byteLength(args.content, 'utf8') > 1_000_000) {
          throw new HttpError(
            413,
            'Files written through the API are limited to 1 MB',
          );
        }
        const branch = normalizeRef(args.branch, repo.defaultBranch);
        const message = optStr(args, 'message') || `Update ${filePath}`;
        const sha = optStr(args, 'sha') || undefined;
        let result: unknown;
        try {
          result = await writeFile(repo.owner, repo.name, {
            path: filePath,
            content: args.content,
            message,
            sha,
            branch,
          });
        } catch (error) {
          // Creating a new file needs no sha; retry once when GitHub says the
          // file exists but no sha was supplied.
          if (sha) throw error;
          const existing = await readFile(
            repo.owner,
            repo.name,
            filePath,
            branch,
          ).catch(() => null);
          if (!existing?.sha) throw error;
          result = await writeFile(repo.owner, repo.name, {
            path: filePath,
            content: args.content,
            message,
            sha: existing.sha,
            branch,
          });
        }
        return {
          ...(result as object),
          ok: true,
          repoId: repo.id,
          path: filePath,
          branch,
        };
      },
    },
    {
      name: 'git_delete_file',
      description:
        'Delete a file or folder from a commission repository (saves a commit).',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          path: { type: 'string' },
          branch: { type: 'string' },
        },
        ['repoId', 'path'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const filePath = normalizeRepoPath(args.path);
        if (!filePath) throw new HttpError(400, 'path is required');
        const branch = normalizeRef(args.branch, repo.defaultBranch);
        const result = await deleteEntry(repo.owner, repo.name, {
          path: filePath,
          branch,
        });
        return { ...result, ok: true, repoId: repo.id, path: filePath, branch };
      },
    },
    {
      name: 'git_create_folder',
      description:
        'Create an empty folder (with a .gitkeep file) in a commission repository.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          path: { type: 'string' },
          branch: { type: 'string' },
        },
        ['repoId', 'path'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const folder = normalizeRepoPath(args.path);
        if (!folder) throw new HttpError(400, 'path is required');
        const branch = normalizeRef(args.branch, repo.defaultBranch);
        const result = await createEntry(repo.owner, repo.name, {
          path: folder,
          type: 'dir',
          branch,
        });
        return { ...result, ok: true, repoId: repo.id, path: folder, branch };
      },
    },
    {
      name: 'git_list_releases',
      description: 'List GitHub releases for a commission repository.',
      inputSchema: schema({ repoId: REPO_ID }, ['repoId']),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        return {
          repoId: repo.id,
          releases: await listReleases(repo.owner, repo.name),
        };
      },
    },
    {
      name: 'git_create_release',
      description: 'Create a GitHub release for a commission repository.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          tag: { type: 'string' },
          title: { type: 'string' },
          body: { type: 'string', description: 'Markdown release notes.' },
          draft: { type: 'boolean' },
          prerelease: { type: 'boolean' },
        },
        ['repoId', 'tag'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const release = await createRelease(repo.owner, repo.name, {
          tag: str(args, 'tag'),
          title: optStr(args, 'title'),
          body: optStr(args, 'body'),
          draft: boolArg(args, 'draft'),
          prerelease: boolArg(args, 'prerelease'),
        });
        return { repoId: repo.id, release };
      },
    },
    {
      name: 'commission_get',
      description:
        'Get one commission repository: runtime settings, environment variables, key state, domains, hosts and recent commands.',
      inputSchema: schema({ repoId: REPO_ID }, ['repoId']),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const cfg = await commissionConfigFor(config, repo.id);
        const data = await readCommissionData(config);
        const hosts = data.hosts
          .filter((host) => host.repoId === repo.id)
          .map((host) => ({ ...hostView(host), logLines: host.logs.length }));
        const commands = data.commands
          .filter((command) => command.repoId === repo.id)
          .slice(0, 15)
          .map((command) => ({
            id: command.id,
            hostId: command.hostId,
            type: command.type,
            summary: command.summary,
            status: command.status,
            output: command.output,
            createdAt: command.createdAt,
            completedAt: command.completedAt,
          }));
        return {
          repo,
          cloneUrl: cloneUrlFor(config, repo),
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
            value: entry.value,
            secret: entry.secret,
            updatedAt: entry.updatedAt,
          })),
          key: keyInfo(cfg),
          tunnel: tunnelView(cfg),
          domains: cfg.domains.map(domainView),
          hosts,
          commands,
          cloudflareConfigured: Boolean(
            process.env.CLOUDFLARE_API_TOKEN &&
            process.env.CLOUDFLARE_ACCOUNT_ID,
          ),
        };
      },
    },
    {
      name: 'commission_update',
      description:
        'Update runtime settings for a commission repository: runCommand, installCommand, port, autoStart, and service hosting (hostingMode auto/command/systemd, serviceSetupScript, serviceCli, serviceUnit, envFile). A port change updates active tunnel ingress. For systemd service projects use commission_configure_service to detect the setup script and custom CLI.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          runCommand: { type: 'string' },
          installCommand: { type: 'string' },
          port: { type: 'number' },
          autoStart: { type: 'boolean' },
          hostingMode: {
            type: 'string',
            enum: [...HOSTING_MODES],
            description:
              'auto uses service mode when the checkout has a hosting setup script, or when serviceCli or serviceUnit is set; systemd forces it; command uses the plain process runner. Omitted keeps the current mode (new commissions default to auto).',
          },
          serviceSetupScript: {
            type: 'string',
            description:
              'Repository-relative hosting setup script, e.g. service/setup.sh.',
          },
          serviceCli: {
            type: 'string',
            description:
              'Custom service CLI command, e.g. niko or nyxen (supports `<cli> service start|stop|restart|status`).',
          },
          serviceUnit: {
            type: 'string',
            description:
              'Systemd unit used when no custom CLI is set, e.g. niko.service.',
          },
          envFile: {
            type: 'string',
            description:
              'Repository-relative worker env file (config default .env; e.g. src/.env). In service mode with .env, the custom CLI template ENV_FILE= path is used when present.',
          },
        },
        ['repoId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const patch: Record<string, unknown> = {};
        if (args.runCommand !== undefined) patch.runCommand = args.runCommand;
        if (args.installCommand !== undefined)
          patch.installCommand = args.installCommand;
        if (args.port !== undefined) patch.port = args.port;
        if (args.autoStart !== undefined) patch.autoStart = args.autoStart;
        for (const key of [
          'hostingMode',
          'serviceSetupScript',
          'serviceCli',
          'serviceUnit',
          'envFile',
        ]) {
          if (args[key] !== undefined) patch[key] = args[key];
        }
        // Switching to systemd without naming the CLI or unit: inspect the
        // repository so a plain commission_update still does the useful thing.
        if (
          patch.hostingMode === 'systemd' &&
          args.serviceCli === undefined &&
          args.serviceUnit === undefined &&
          githubConfigured()
        ) {
          try {
            const detected = await detectProjectService(repo);
            if (detected.setupScript && args.serviceSetupScript === undefined)
              patch.serviceSetupScript = detected.setupScript;
            if (detected.cli) patch.serviceCli = detected.cli;
            if (detected.unit) patch.serviceUnit = detected.unit;
            if (args.envFile === undefined) patch.envFile = detected.envFile;
          } catch {
            // Detection is a convenience; the explicit patch still applies.
          }
        }
        const cfg = await updateCommissionConfig(config, repo.id, patch);
        if (patch.port !== undefined && process.env.CLOUDFLARE_API_TOKEN) {
          try {
            const { syncTunnelIngress } = await import('./hosting.ts');
            await syncTunnelIngress(config, repo.id);
          } catch {
            // The settings are saved; ingress sync can be retried by domain_status.
          }
        }
        return {
          repoId: repo.id,
          runtime: {
            runCommand: cfg.runCommand,
            installCommand: cfg.installCommand,
            port: cfg.port,
            autoStart: cfg.autoStart,
          },
          service: cfg.service,
        };
      },
    },
    {
      name: 'commission_detect_service',
      description:
        'Inspect a commission repository for its systemd service design without changing settings: hosting setup script (service/setup.sh), custom service CLI (service/cli/bin/<name>), unit (service/<name>.service) and the env file the CLI reads (e.g. .env or src/.env). Returns the detected values and the current service config.',
      inputSchema: schema({ repoId: REPO_ID }, ['repoId']),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const cfg = await commissionConfigFor(config, repo.id);
        if (!githubConfigured()) {
          throw new HttpError(
            503,
            'GITHUB_TOKEN is not configured, so the repository files cannot be inspected. Pass serviceSetupScript, serviceCli and serviceUnit to commission_configure_service instead.',
          );
        }
        let detected: DetectedProjectService;
        try {
          detected = await detectProjectService(repo);
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(
            502,
            `Could not inspect ${repo.owner}/${repo.name}: ${(error as Error).message}`,
          );
        }
        return {
          repoId: repo.id,
          current: cfg.service,
          detected,
          hasSetupScript: Boolean(detected.setupScript),
          hasCustomCli: Boolean(detected.cli),
          hasUnit: Boolean(detected.unit),
          note: detected.setupScript
            ? `nyx setup runs ${detected.setupScript} automatically in systemd or auto mode.`
            : 'No hosting setup script was found. Configure serviceSetupScript or use command hosting.',
        };
      },
    },
    {
      name: 'commission_configure_service',
      description:
        'Configure a commission repository to use its systemd service design. Defaults its hostingMode argument to systemd (the stored commission default is auto) and inspects the repo for the hosting setup script (service/setup.sh), custom CLI (service/cli/bin/niko -> niko) and unit (service/niko.service). During nyx setup the setup script runs automatically, then the worker is managed with `<cli> service start|stop|restart|status` or systemctl when only a unit is set.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          hostingMode: {
            type: 'string',
            enum: [...HOSTING_MODES],
            description:
              'Default systemd. auto picks service mode when the checkout has a hosting setup script, or when serviceCli or serviceUnit is set; command forces the process runner.',
          },
          serviceSetupScript: {
            type: 'string',
            description:
              'Repository-relative hosting setup script; auto-detected when omitted.',
          },
          serviceCli: {
            type: 'string',
            description:
              'Custom CLI command installed by the setup script, e.g. niko or nyxen; auto-detected when omitted.',
          },
          serviceUnit: {
            type: 'string',
            description:
              'Systemd unit used when no custom CLI is set; auto-detected when omitted.',
          },
          envFile: {
            type: 'string',
            description:
              'Repository-relative env file the worker reads; auto-detected when omitted (config default .env; in service mode with .env, the CLI template ENV_FILE= path is used when present).',
          },
          port: { type: 'number' },
          runCommand: { type: 'string' },
          installCommand: { type: 'string' },
          detect: {
            type: 'boolean',
            description:
              'Inspect the repository for missing fields (default true).',
          },
        },
        ['repoId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const existing = await commissionConfigFor(config, repo.id);
        const mode = String(args.hostingMode ?? 'systemd')
          .trim()
          .toLowerCase();
        if (!HOSTING_MODES.includes(mode as (typeof HOSTING_MODES)[number])) {
          throw new HttpError(
            400,
            'hostingMode must be auto, command or systemd',
          );
        }
        const shouldDetect = boolArg(args, 'detect', true);
        const needsDetection =
          args.serviceSetupScript === undefined ||
          args.serviceCli === undefined ||
          args.serviceUnit === undefined ||
          args.envFile === undefined;
        let detected: DetectedProjectService | null = null;
        let detectionError = '';
        if (shouldDetect && needsDetection) {
          if (!githubConfigured()) {
            detectionError =
              'GITHUB_TOKEN is not configured, so the repository was not inspected.';
          } else {
            try {
              detected = await detectProjectService(repo);
            } catch (error) {
              detectionError = (error as Error).message;
            }
          }
        }
        const serviceSetupScript =
          args.serviceSetupScript !== undefined
            ? args.serviceSetupScript
            : detected?.setupScript || existing.service.setupScript;
        const serviceCli =
          args.serviceCli !== undefined
            ? args.serviceCli
            : detected?.cli || existing.service.cli;
        const serviceUnit =
          args.serviceUnit !== undefined
            ? args.serviceUnit
            : detected?.unit || existing.service.unit;
        const envFile =
          args.envFile !== undefined
            ? args.envFile
            : detected?.envFile || existing.service.envFile;
        if (
          mode === 'systemd' &&
          !String(serviceCli).trim() &&
          !String(serviceUnit).trim()
        ) {
          throw new HttpError(
            400,
            'No custom service CLI or systemd unit was detected. Pass serviceCli (e.g. niko) or serviceUnit (e.g. niko.service), or add service/cli/bin/<name> or service/<name>.service to the repository.',
          );
        }
        const patch: Record<string, unknown> = {
          hostingMode: mode,
          serviceSetupScript,
          serviceCli,
          serviceUnit,
          envFile,
        };
        if (args.port !== undefined) patch.port = args.port;
        if (args.runCommand !== undefined) patch.runCommand = args.runCommand;
        if (args.installCommand !== undefined)
          patch.installCommand = args.installCommand;
        const cfg = await updateCommissionConfig(config, repo.id, patch);
        if (args.port !== undefined && cloudflareConfigured()) {
          try {
            const { syncTunnelIngress } = await import('./hosting.ts');
            await syncTunnelIngress(config, repo.id);
          } catch {
            // The settings are saved; ingress sync can be retried by domain_status.
          }
        }
        return {
          ok: true,
          repoId: repo.id,
          runtime: {
            runCommand: cfg.runCommand,
            installCommand: cfg.installCommand,
            port: cfg.port,
            autoStart: cfg.autoStart,
          },
          service: cfg.service,
          detected,
          detectionError: detectionError || undefined,
          setupScriptPresent: Boolean(detected?.setupScript),
          nextSteps: [
            'Call commission_rotate_key (or use the existing key) and run `nyx setup <key>` on the client machine.',
            'nyx setup writes the env file, runs the hosting setup script automatically when it exists, then starts the worker through the custom CLI.',
            'Use host_push_update or host_command setup_service to re-run the setup script and restart the service after changes.',
          ],
        };
      },
    },
    {
      name: 'commission_set_env',
      description:
        'Set (create or replace) an environment variable for a commission repository. Hosts receive it on their next poll and restart the app.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          key: { type: 'string' },
          value: { type: 'string' },
          secret: { type: 'boolean', description: 'Default true.' },
        },
        ['repoId', 'key', 'value'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const entry = await setCommissionEnv(config, repo.id, {
          key: args.key,
          value: args.value,
          secret: args.secret,
        });
        return {
          ok: true,
          repoId: repo.id,
          variable: {
            id: entry.id,
            key: entry.key,
            secret: entry.secret,
            updatedAt: entry.updatedAt,
          },
        };
      },
    },
    {
      name: 'commission_delete_env',
      description:
        'Delete an environment variable from a commission repository.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          key: { type: 'string', description: 'Variable key.' },
          envId: { type: 'string', description: 'Variable id, when known.' },
        },
        ['repoId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const cfg = await commissionConfigFor(config, repo.id);
        const envId = optStr(args, 'envId');
        const key = optStr(args, 'key');
        const entry = cfg.env.find(
          (item) => (envId && item.id === envId) || (key && item.key === key),
        );
        if (!entry) throw new HttpError(404, 'Environment variable not found');
        await removeCommissionEnv(config, repo.id, entry.id);
        return { ok: true, repoId: repo.id, key: entry.key };
      },
    },
    {
      name: 'commission_rotate_key',
      description:
        'Create or rotate the commission setup key for a repository. The key is returned once; the client uses it with `nyx setup <key>`.',
      inputSchema: schema({ repoId: REPO_ID }, ['repoId']),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const { key, info } = await rotateCommissionKey(config, repo.id);
        return {
          repoId: repo.id,
          key,
          hint: info.hint,
          createdAt: info.createdAt,
          setup: `nyx setup ${key}`,
        };
      },
    },
    {
      name: 'host_list',
      description:
        'List CLI hosts (client VMs and machines) with online status, app status, tunnel status and last seen time.',
      inputSchema: schema({ repoId: REPO_ID }),
      handler: async (args) => {
        const ref = optStr(args, 'repoId');
        const repoId = ref ? (await resolveRepo(config, ref)).id : '';
        const data = await readCommissionData(config);
        return {
          hosts: data.hosts
            .filter((host) => !repoId || host.repoId === repoId)
            .map((host) => ({ ...hostView(host), logLines: host.logs.length })),
        };
      },
    },
    {
      name: 'host_logs',
      description: 'Read recent application logs uploaded by a CLI host.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          hostId: { type: 'string' },
          lines: {
            type: 'number',
            description: 'How many trailing lines, default 100.',
          },
        },
        ['repoId', 'hostId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const result = await hostLogs(config, repo.id, str(args, 'hostId'));
        if (!result)
          throw new HttpError(404, 'Host not found for this repository');
        const count = Number(args.lines);
        const logs =
          Number.isFinite(count) && count > 0
            ? result.logs.slice(-Math.min(count, 400))
            : result.logs;
        return { ...result, logs };
      },
    },
    {
      name: 'host_command',
      description:
        'Queue a command for one host (hostId) or all hosts of the repo: update, restart, start, stop, run (command), write_file (path, content), read_file (path), logs, tunnel, env, setup_service (run the project hosting setup script again). In systemd service mode start/stop/restart/logs/update use the custom service CLI or systemctl. Output is saved for host_command_status.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          hostId: {
            type: 'string',
            description: 'Omit to target every host of the repo.',
          },
          type: {
            type: 'string',
            enum: [...COMMAND_TYPES],
          },
          command: {
            type: 'string',
            description: 'Shell command for type=run.',
          },
          path: {
            type: 'string',
            description: 'Repo-relative path for read_file/write_file.',
          },
          content: {
            type: 'string',
            description: 'File content for write_file.',
          },
        },
        ['repoId', 'type'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const type = str(args, 'type') as CommandType;
        if (!COMMAND_TYPES.includes(type)) {
          throw new HttpError(
            400,
            `type must be one of ${COMMAND_TYPES.join(', ')}`,
          );
        }
        let cmdArgs: string[] = [];
        let summary = `MCP ${type}`;
        if (type === 'run') {
          const command = str(args, 'command');
          cmdArgs = [command];
          summary = `Run: ${command.slice(0, 80)}`;
        } else if (type === 'write_file') {
          const targetPath = normalizeRepoPath(str(args, 'path'));
          if (!targetPath)
            throw new HttpError(400, 'path is required for write_file');
          if (typeof args.content !== 'string') {
            throw new HttpError(400, 'content is required for write_file');
          }
          if (Buffer.byteLength(args.content, 'utf8') > 200_000) {
            throw new HttpError(
              413,
              'write_file content is limited to 200000 bytes',
            );
          }
          cmdArgs = [targetPath, args.content];
          summary = `Write ${targetPath} on host`;
        } else if (type === 'read_file') {
          cmdArgs = [normalizeRepoPath(str(args, 'path'))];
          if (!cmdArgs[0])
            throw new HttpError(400, 'path is required for read_file');
          summary = `Read ${cmdArgs[0]} from host`;
        }
        const hostId = optStr(args, 'hostId');
        const commands = await queueCommand(config, repo.id, {
          hostId: hostId || undefined,
          type,
          args: cmdArgs,
          summary,
        });
        return {
          ok: true,
          repoId: repo.id,
          commands: commands.map((command) => ({
            id: command.id,
            hostId: command.hostId,
            type: command.type,
            status: command.status,
          })),
          note: 'Hosts poll every few seconds. Read the output with host_command_status.',
        };
      },
    },
    {
      name: 'host_push_update',
      description:
        'Push the latest repository update to running hosts: git fetch/reset to the default branch, run the install command, re-run the project hosting setup script when present, and restart the app or systemd service.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          hostId: { type: 'string', description: 'Omit to update every host.' },
        },
        ['repoId'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const commands = await queueCommand(config, repo.id, {
          hostId: optStr(args, 'hostId') || undefined,
          type: 'update',
          summary: `Push ${repo.defaultBranch} update to host`,
        });
        return {
          ok: true,
          repoId: repo.id,
          commands: commands.map((command) => ({
            id: command.id,
            hostId: command.hostId,
            type: command.type,
            status: command.status,
          })),
        };
      },
    },
    {
      name: 'host_command_status',
      description: 'Read the status and output of a queued host command.',
      inputSchema: schema({ repoId: REPO_ID, commandId: { type: 'string' } }, [
        'repoId',
        'commandId',
      ]),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const command = await commandForRepo(
          config,
          repo.id,
          str(args, 'commandId'),
        );
        if (!command) throw new HttpError(404, 'Command not found');
        return { command };
      },
    },
    {
      name: 'cloudflare_status',
      description:
        'Check whether the server is connected to the Cloudflare account.',
      inputSchema: EMPTY_SCHEMA,
      handler: async () => ({ cloudflare: await cloudflareStatus() }),
    },
    {
      name: 'domain_setup',
      description:
        'Connect a client domain to a commission repo. First call adds the zone and returns Cloudflare nameservers (pending); call again after the client changes nameservers to finish tunnel + DNS setup. Running hosts pick up the tunnel automatically.',
      inputSchema: schema(
        {
          repoId: REPO_ID,
          domain: {
            type: 'string',
            description: 'Domain apex, e.g. example.com.',
          },
          subdomain: {
            type: 'string',
            description: 'Optional label, e.g. app; empty for the root domain.',
          },
        },
        ['repoId', 'domain'],
      ),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const result = await setupDomain(config, repo, {
          domain: args.domain,
          subdomain: args.subdomain ?? '',
        });
        return {
          repoId: repo.id,
          pending: result.pending,
          domain: domainView(result.domain),
          nameservers: result.nameservers,
          message: result.message,
          nextStep: result.pending
            ? 'Ask the client to set these nameservers at their registrar, then call domain_setup again.'
            : 'The tunnel and DNS are ready. Running hosts start cloudflared on their next poll.',
        };
      },
    },
    {
      name: 'domain_status',
      description:
        'Refresh pending domains and show the domains, tunnel and hosts for a commission repo.',
      inputSchema: schema({ repoId: REPO_ID }, ['repoId']),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const cfg = await refreshDomains(config, repo.id);
        const data = await readCommissionData(config);
        return {
          repoId: repo.id,
          cloudflareConfigured: Boolean(
            process.env.CLOUDFLARE_API_TOKEN &&
            process.env.CLOUDFLARE_ACCOUNT_ID,
          ),
          tunnel: tunnelView(cfg),
          domains: cfg.domains.map(domainView),
          hosts: data.hosts
            .filter((host) => host.repoId === repo.id)
            .map(hostView),
        };
      },
    },
    {
      name: 'domain_remove',
      description: 'Disconnect a custom domain from a commission repo.',
      inputSchema: schema({ repoId: REPO_ID, domainId: { type: 'string' } }, [
        'repoId',
        'domainId',
      ]),
      handler: async (args) => {
        const repo = await resolveRepo(config, str(args, 'repoId'));
        const cfg = await removeDomain(config, repo.id, str(args, 'domainId'));
        return {
          ok: true,
          repoId: repo.id,
          domains: cfg.domains.map(domainView),
        };
      },
    },
    {
      name: 'invoice_list',
      description: 'List payment invoices.',
      inputSchema: EMPTY_SCHEMA,
      handler: async () => ({ invoices: await listInvoices(config.dataDir) }),
    },
    {
      name: 'invoice_create',
      description: 'Create a payment invoice for a client.',
      inputSchema: schema(
        {
          clientName: { type: 'string' },
          clientEmail: { type: 'string' },
          description: { type: 'string' },
          amount: { type: 'number' },
          currency: {
            type: 'string',
            description: 'Three-letter code, default USD.',
          },
          dueDate: { type: 'string', description: 'YYYY-MM-DD.' },
          notes: { type: 'string' },
          status: { type: 'string', enum: ['draft', 'sent', 'paid', 'void'] },
        },
        ['clientName', 'description', 'amount'],
      ),
      handler: async (args) => {
        const invoice = await createInvoice(config.dataDir, {
          clientName: args.clientName,
          clientEmail: args.clientEmail ?? '',
          description: args.description,
          amount: args.amount,
          currency: args.currency ?? 'USD',
          dueDate: args.dueDate ?? null,
          notes: args.notes ?? '',
          status: args.status ?? 'draft',
        });
        return {
          invoice,
          publicUrl: `${config.publicUrl ?? ''}/invoice/${invoice.id}`,
        };
      },
    },
    {
      name: 'invoice_update',
      description:
        'Update an invoice: clientName, clientEmail, description, amount, currency, dueDate, notes, status (draft/sent/paid/void) or paymentUrl.',
      inputSchema: schema(
        {
          id: { type: 'string' },
          clientName: { type: 'string' },
          clientEmail: { type: 'string' },
          description: { type: 'string' },
          amount: { type: 'number' },
          currency: { type: 'string' },
          dueDate: { type: 'string' },
          notes: { type: 'string' },
          status: { type: 'string', enum: ['draft', 'sent', 'paid', 'void'] },
          paymentUrl: { type: 'string' },
        },
        ['id'],
      ),
      handler: async (args) => {
        const id = str(args, 'id');
        const patch: Record<string, unknown> = {};
        for (const key of [
          'clientName',
          'clientEmail',
          'description',
          'amount',
          'currency',
          'dueDate',
          'notes',
          'status',
          'paymentUrl',
        ]) {
          if (args[key] !== undefined) patch[key] = args[key];
        }
        const invoice = await updateInvoice(config.dataDir, id, patch);
        return { invoice };
      },
    },
    {
      name: 'invoice_delete',
      description: 'Delete an invoice.',
      inputSchema: schema({ id: { type: 'string' } }, ['id']),
      handler: async (args) => {
        await deleteInvoice(config.dataDir, str(args, 'id'));
        return { ok: true };
      },
    },
    {
      name: 'invoice_checkout',
      description:
        'Create an OxaPay checkout link for an invoice and save it on the invoice.',
      inputSchema: schema({ id: { type: 'string' } }, ['id']),
      handler: async (args) => {
        const id = str(args, 'id');
        const invoice = await findInvoice(config.dataDir, id);
        if (!invoice) throw new HttpError(404, 'Invoice not found');
        const payment = await createOxaPayment({
          amount: invoice.amount,
          currency: invoice.currency,
          email: invoice.clientEmail || undefined,
          description: `${invoice.number} — ${invoice.description}`,
        });
        if (!payment.ok) throw new HttpError(502, payment.error);
        const updated = await updateInvoice(config.dataDir, invoice.id, {
          paymentUrl: payment.paymentUrl,
          paymentTrackId: payment.trackId ?? '',
        });
        return { invoice: updated };
      },
    },
    {
      name: 'commission_get_or_create',
      description:
        'Find a commission repository by owner/name; when it does not exist and create=true, add the existing GitHub repo to the commission portal.',
      inputSchema: schema(
        {
          repo: { type: 'string', description: 'owner/name' },
          visibility: {
            type: 'string',
            enum: ['private', 'public', 'unlisted'],
          },
          create: { type: 'boolean' },
        },
        ['repo'],
      ),
      handler: async (args) => {
        const full = str(args, 'repo');
        const parts = full.split('/');
        if (parts.length !== 2)
          throw new HttpError(400, 'Use the form owner/repo');
        const owner = (parts[0] ?? '').trim();
        const name = (parts[1] ?? '').trim();
        const git = await readGitData(config);
        let repo = findGitRepoByName(git, owner, name);
        if (!repo) {
          if (!boolArg(args, 'create')) {
            throw new HttpError(
              404,
              `${full} is not a commission repository yet`,
            );
          }
          const info = await getRepo(owner, name);
          repo = await addGitRepo(config, {
            owner: info.owner,
            name: info.name,
            defaultBranch: info.defaultBranch,
            description: info.description,
            private: info.private,
            visibility: gitVisibility(args.visibility, 'private'),
          });
        }
        const cfg = await commissionConfigFor(config, repo.id);
        return {
          repo,
          created: !findGitRepo(git, repo.id),
          cloneUrl: cloneUrlFor(config, repo),
          runtime: {
            runCommand: cfg.runCommand,
            installCommand: cfg.installCommand,
            port: cfg.port,
            autoStart: cfg.autoStart,
          },
          service: cfg.service,
        };
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// JSON-RPC handling
// ---------------------------------------------------------------------------

const SERVER_INFO = {
  name: 'nyx-commissions',
  title: 'Nyxen Commissions',
  version: '1.0.0',
};

const INSTRUCTIONS =
  'Use docs_list and docs_read first for full documentation. Tools manage commission repositories, systemd service hosting with custom project CLIs, environment variables, hosts (logs and remote commands), custom domains with Cloudflare tunnels, and invoices.';

interface RpcError {
  code: number;
  message: string;
}

const rpcResult = (id: unknown, result: unknown): Response =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

const rpcError = (id: unknown, error: RpcError, status = 200): Response =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id, error }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

function toolList(tools: ToolDefinition[]) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  }));
}

export function toolSummaries(): Array<{ name: string; description: string }> {
  // A configuration-free view for the admin console. Tool descriptions live in
  // `buildTools`, so build with a throwaway config shape.
  const tools = buildTools({} as Config);
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
  }));
}

export function createMcpHandler(
  config: Config,
): (request: Request) => Promise<Response> {
  const tools = buildTools(config);
  const toolMap = new Map(tools.map((tool) => [tool.name, tool]));

  const handleOne = async (
    message: Record<string, unknown>,
  ): Promise<Response | null> => {
    const id = message.id;
    const method = typeof message.method === 'string' ? message.method : '';
    const hasId = id !== undefined && id !== null;
    if (!method) {
      return hasId
        ? rpcError(id, { code: -32600, message: 'Invalid Request' })
        : null;
    }
    if (!hasId || method.startsWith('notifications/')) {
      // Notifications (for example notifications/initialized) need no reply.
      return null;
    }
    try {
      if (method === 'initialize') {
        const params = (message.params ?? {}) as Record<string, unknown>;
        const requested =
          typeof params.protocolVersion === 'string'
            ? params.protocolVersion
            : '2025-03-26';
        return rpcResult(id, {
          protocolVersion: requested,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      if (method === 'ping') return rpcResult(id, {});
      if (method === 'tools/list') {
        return rpcResult(id, { tools: toolList(tools) });
      }
      if (method === 'resources/list') {
        return rpcResult(id, {
          resources: listDocs().map((doc) => ({
            uri: `nyx-docs://${doc.slug}`,
            name: doc.title,
            description: doc.description,
            mimeType: 'text/markdown',
          })),
        });
      }
      if (method === 'resources/read') {
        const params = (message.params ?? {}) as Record<string, unknown>;
        const uri = typeof params.uri === 'string' ? params.uri : '';
        const slug = uri.replace(/^nyx-docs:\/\//, '');
        const doc = readDoc(slug);
        if (!doc) {
          return rpcResult(id, {
            contents: [],
          });
        }
        return rpcResult(id, {
          contents: [
            {
              uri,
              mimeType: 'text/markdown',
              text: doc.content,
            },
          ],
        });
      }
      if (method === 'tools/call') {
        const params = (message.params ?? {}) as Record<string, unknown>;
        const name = typeof params.name === 'string' ? params.name : '';
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const tool = toolMap.get(name);
        if (!tool) {
          return rpcResult(id, {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true,
          });
        }
        try {
          const result = await tool.handler(
            args && typeof args === 'object' ? args : {},
          );
          return rpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: false,
          });
        } catch (error) {
          const messageText =
            error instanceof Error ? error.message : 'Tool failed';
          return rpcResult(id, {
            content: [{ type: 'text', text: messageText }],
            isError: true,
          });
        }
      }
      return rpcError(id, {
        code: -32601,
        message: `Method not found: ${method}`,
      });
    } catch (error) {
      return rpcError(id, {
        code: -32603,
        message: error instanceof Error ? error.message : 'Internal error',
      });
    }
  };

  return async (request: Request): Promise<Response> => {
    const method = request.method.toUpperCase();
    const cors: Record<string, string> = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers':
        'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
      'access-control-allow-methods': 'POST, GET, OPTIONS, DELETE',
      'cache-control': 'no-store',
    };
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (method === 'DELETE') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (method === 'GET') {
      return new Response(
        JSON.stringify({
          name: SERVER_INFO.name,
          transport: 'streamable-http',
          endpoint: '/mcp',
          authentication: 'Bearer token from the admin console',
        }),
        {
          status: 405,
          headers: {
            ...cors,
            allow: 'POST, OPTIONS, DELETE',
            'content-type': 'application/json; charset=utf-8',
          },
        },
      );
    }
    const auth = request.headers.get('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    const token = match?.[1]?.trim() ?? '';
    if (!(await tokenValid(config, token))) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32001,
            message: 'Invalid or missing MCP bearer token',
          },
        }),
        {
          status: 401,
          headers: {
            ...cors,
            'www-authenticate': 'Bearer realm="nyx-mcp"',
            'content-type': 'application/json; charset=utf-8',
          },
        },
      );
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return rpcError(null, { code: -32700, message: 'Parse error' });
    }
    if (Array.isArray(body)) {
      const responses: unknown[] = [];
      for (const item of body) {
        const response = await handleOne(
          (item ?? {}) as Record<string, unknown>,
        );
        if (response) responses.push(await response.json());
      }
      if (responses.length === 0)
        return new Response(null, { status: 202, headers: cors });
      return new Response(JSON.stringify(responses), {
        headers: { ...cors, 'content-type': 'application/json; charset=utf-8' },
      });
    }
    const response = await handleOne((body ?? {}) as Record<string, unknown>);
    if (!response) return new Response(null, { status: 202, headers: cors });
    for (const [name, value] of Object.entries(cors))
      response.headers.set(name, value);
    return response;
  };
}

export function mcpInfoPage(config: Config): string {
  const url = mcpUrl(config);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Nyxen MCP</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d12;color:#e5e7eb;font:15px/1.6 system-ui,sans-serif;text-align:center;padding:2rem}strong{display:block;font-size:1.25rem;margin-bottom:.5rem}code{background:#161b26;padding:.15rem .4rem;border-radius:.4rem}</style></head><body><div><strong>Nyxen MCP server</strong>Connect in Freebuff under Integrations with the endpoint <code>${url.endpoint || '/mcp'}</code> and the bearer token from the admin console.</div></body></html>`;
}
