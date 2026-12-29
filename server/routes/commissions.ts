/**
 * Admin API for commission hosting: runtime settings, environment variables,
 * setup keys, custom domains, hosts and remote commands.
 */
import type { Config } from '../config.ts';
import { isSameOrigin, requestOrigin, type AdminUser } from '../auth.ts';
import { cloudflareConfigured, cloudflareStatus } from '../cloudflare.ts';
import {
  COMMAND_TYPES,
  commissionConfigFor,
  keyInfo,
  queueCommand,
  readCommissionData,
  removeCommissionEnv,
  revokeCommissionKey,
  rotateCommissionKey,
  setCommissionEnv,
  updateCommissionConfig,
  updateCommissionEnv,
  hostView,
  type CommandType,
} from '../commissions.ts';
import { findGitRepo, readGitData } from '../git.ts';
import {
  domainView,
  hostLogs,
  refreshDomains,
  removeDomain,
  setupDomain,
  syncTunnelIngress,
  tunnelView,
} from '../hosting.ts';
import { HttpError, json, type RouteContext } from '../http/response.ts';

const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

export interface CommissionAdminRoutes {
  state(context: RouteContext): Promise<Response>;
  updateConfig(context: RouteContext): Promise<Response>;
  addEnv(context: RouteContext): Promise<Response>;
  updateEnv(context: RouteContext): Promise<Response>;
  removeEnv(context: RouteContext): Promise<Response>;
  rotateKey(context: RouteContext): Promise<Response>;
  revokeKey(context: RouteContext): Promise<Response>;
  setupDomain(context: RouteContext): Promise<Response>;
  removeDomain(context: RouteContext): Promise<Response>;
  queueCommand(context: RouteContext): Promise<Response>;
  hostLogs(context: RouteContext): Promise<Response>;
}

export function createCommissionAdminRoutes(
  config: Config,
  ownerOf: (context: RouteContext) => Promise<AdminUser | null>,
): CommissionAdminRoutes {
  const requireOwner = async (context: RouteContext): Promise<AdminUser> => {
    const owner = await ownerOf(context);
    if (!owner) throw new HttpError(401, 'Sign in to the admin console first');
    return owner;
  };
  const requireMutation = (context: RouteContext): void => {
    if (!isSameOrigin(context)) {
      throw new HttpError(403, 'Cross-origin request rejected');
    }
  };
  const repoIdOf = (context: RouteContext): string =>
    (context.params.repoId ?? '').trim();
  const requireRepo = async (context: RouteContext) => {
    const data = await readGitData(config);
    const repo = findGitRepo(data, repoIdOf(context));
    if (!repo) throw new HttpError(404, 'Commission repository not found');
    return repo;
  };

  return {
    async state(context) {
      await requireOwner(context);
      const git = await readGitData(config);
      const data = await readCommissionData(config);
      const origin = config.publicUrl ?? requestOrigin(context);
      // Refresh any pending domain whose nameservers are now live.
      if (cloudflareConfigured()) {
        for (const repo of git.repos) {
          const cfg = data.configs.find((entry) => entry.repoId === repo.id);
          if (cfg?.domains.some((entry) => entry.status === 'pending-ns')) {
            try {
              await refreshDomains(config, repo.id);
            } catch {
              // The state still returns the pending entry.
            }
          }
        }
      }
      const fresh = await readCommissionData(config);
      return noStore({
        cloudflare: await cloudflareStatus(),
        cli: {
          install: `${origin}/cli/install`,
          nyx: `${origin}/cli/nyx`,
        },
        repos: git.repos.map((repo) => {
          const cfg =
            fresh.configs.find((entry) => entry.repoId === repo.id) ?? null;
          const hosts = fresh.hosts.filter((host) => host.repoId === repo.id);
          return {
            repo,
            runtime: cfg
              ? {
                  runCommand: cfg.runCommand,
                  installCommand: cfg.installCommand,
                  port: cfg.port,
                  autoStart: cfg.autoStart,
                }
              : {
                  runCommand: 'npm start',
                  installCommand: 'npm install',
                  port: 3000,
                  autoStart: true,
                },
            service: cfg?.service ?? {
              mode: 'auto',
              setupScript: 'service/setup.sh',
              cli: '',
              unit: '',
              envFile: '.env',
            },
            env: cfg?.env ?? [],
            key: cfg
              ? keyInfo(cfg)
              : { configured: false, hint: '', createdAt: '' },
            tunnel: cfg
              ? tunnelView(cfg)
              : { configured: false, hostnames: [] },
            domains: cfg?.domains.map(domainView) ?? [],
            hosts: hosts.map(hostView),
            commands: fresh.commands
              .filter((command) => command.repoId === repo.id)
              .slice(0, 12),
          };
        }),
      });
    },

    async updateConfig(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      const before = await commissionConfigFor(config, repo.id);
      const cfg = await updateCommissionConfig(
        config,
        repo.id,
        (context.body ?? {}) as Record<string, unknown>,
      );
      if (cfg.port !== before.port && cloudflareConfigured()) {
        try {
          await syncTunnelIngress(config, repo.id);
        } catch (error) {
          throw new HttpError(
            502,
            `Settings saved, but the tunnel could not be updated: ${(error as Error).message}`,
          );
        }
      }
      return noStore({
        repoId: repo.id,
        runtime: {
          runCommand: cfg.runCommand,
          installCommand: cfg.installCommand,
          port: cfg.port,
          autoStart: cfg.autoStart,
        },
        service: cfg.service,
      });
    },

    async addEnv(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      const entry = await setCommissionEnv(
        config,
        repo.id,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ env: entry }, 201);
    },

    async updateEnv(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      const entry = await updateCommissionEnv(
        config,
        repo.id,
        (context.params.envId ?? '').trim(),
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ env: entry });
    },

    async removeEnv(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      await removeCommissionEnv(
        config,
        repo.id,
        (context.params.envId ?? '').trim(),
      );
      return noStore({ ok: true });
    },

    async rotateKey(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      const { key, info } = await rotateCommissionKey(config, repo.id);
      return noStore(
        {
          key,
          info: {
            configured: true,
            hint: info.hint,
            createdAt: info.createdAt,
          },
        },
        201,
      );
    },

    async revokeKey(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      await revokeCommissionKey(config, repo.id);
      return noStore({ ok: true });
    },

    async setupDomain(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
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
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      const cfg = await removeDomain(
        config,
        repo.id,
        (context.params.domainId ?? '').trim(),
      );
      return noStore({ ok: true, domains: cfg.domains.map(domainView) });
    },

    async queueCommand(context) {
      await requireOwner(context);
      requireMutation(context);
      const repo = await requireRepo(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const type = String(body.type ?? '') as CommandType;
      if (!COMMAND_TYPES.includes(type)) {
        throw new HttpError(
          400,
          `type must be one of ${COMMAND_TYPES.join(', ')}`,
        );
      }
      let args: string[] = [];
      let summary = `Admin ${type}`;
      if (type === 'run') {
        const command =
          typeof body.command === 'string' ? body.command.trim() : '';
        if (!command) throw new HttpError(400, 'command is required for run');
        args = [command];
        summary = `Run: ${command.slice(0, 80)}`;
      } else if (type === 'write_file') {
        const filePath = typeof body.path === 'string' ? body.path.trim() : '';
        if (!filePath)
          throw new HttpError(400, 'path is required for write_file');
        if (typeof body.content !== 'string') {
          throw new HttpError(400, 'content is required for write_file');
        }
        if (Buffer.byteLength(body.content, 'utf8') > 200_000) {
          throw new HttpError(
            413,
            'write_file content is limited to 200000 bytes',
          );
        }
        args = [filePath, body.content];
        summary = `Write ${filePath} on host`;
      } else if (type === 'read_file') {
        const filePath = typeof body.path === 'string' ? body.path.trim() : '';
        if (!filePath)
          throw new HttpError(400, 'path is required for read_file');
        args = [filePath];
        summary = `Read ${filePath} from host`;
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
            summary: command.summary,
          })),
        },
        201,
      );
    },

    async hostLogs(context) {
      await requireOwner(context);
      const repo = await requireRepo(context);
      const result = await hostLogs(
        config,
        repo.id,
        (context.params.hostId ?? '').trim(),
      );
      if (!result)
        throw new HttpError(404, 'Host not found for this repository');
      return noStore(result);
    },
  };
}
