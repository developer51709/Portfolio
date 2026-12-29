/**
 * Routes for the `nyx` CLI: setup key exchange, the host poll endpoint, log
 * uploads, command results and a small queue endpoint used by `nyx update`.
 *
 * Hosts authenticate with a per-host bearer token minted by `setup`. The poll
 * response is a line-based shell format for the bash CLI by default, so older
 * installed agents work without an extra header. JSON is available when the
 * request asks for it with `Accept: application/json` or `X-Nyx-Format: json`.
 */
import nyxScriptRaw from '../../cli/nyx.sh';
import installScriptRaw from '../../cli/install.sh';
import type { Config } from '../config.ts';
import { rateLimiter } from '../http/rate-limit.ts';
import { HttpError, json, type RouteContext } from '../http/response.ts';
import {
  claimCommands,
  commissionConfigFor,
  commissionConfigStatusFor,
  completeCommand,
  envFileFor,
  hostForToken,
  hostView,
  isHostOnline,
  parseCommissionEnvFile,
  queueCommand,
  registerHost,
  replaceCommissionEnv,
  repoForHost,
  touchHost,
  type CommandType,
  type CommissionHost,
} from '../commissions.ts';
import { readGitData } from '../git.ts';

const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

const shQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

const b64 = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64');

const wantsText = (context: RouteContext): boolean => {
  const format = context.request.headers.get('x-nyx-format')?.toLowerCase();
  if (format === 'text') return true;
  if (format === 'json') return false;
  const accept = context.request.headers.get('accept')?.toLowerCase() ?? '';
  return !accept.includes('application/json');
};

const plainResponse = (body: string, status = 200): Response =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

const bearer = (context: RouteContext): string => {
  const header = context.request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() ?? '';
};

const requireHost = async (
  config: Config,
  context: RouteContext,
): Promise<CommissionHost> => {
  const token = bearer(context);
  const host = token ? await hostForToken(config, token) : null;
  if (!host) throw new HttpError(401, 'Unknown or revoked host token');
  return host;
};

const gitOriginFor = (context: RouteContext, config: Config): string => {
  if (config.gitOrigin) return config.gitOrigin;
  const origin = new URL(context.url.origin);
  return `${origin.origin}/git`;
};

const cloneUrl = (
  context: RouteContext,
  config: Config,
  owner: string,
  name: string,
): string => `${gitOriginFor(context, config)}/${owner}/${name}.git`;

export function nyxScript(origin: string): string {
  return nyxScriptRaw.replaceAll('__NYX_SERVER__', origin.replace(/\/+$/, ''));
}

export function installScript(origin: string): string {
  return installScriptRaw.replaceAll(
    '__NYX_SERVER__',
    origin.replace(/\/+$/, ''),
  );
}

export function cliOrigin(config: Config, context?: RouteContext): string {
  if (config.publicUrl) return config.publicUrl;
  if (context) return context.url.origin;
  return '';
}

export interface CliRoutes {
  setup(context: RouteContext): Promise<Response>;
  state(context: RouteContext): Promise<Response>;
  result(context: RouteContext): Promise<Response>;
  logs(context: RouteContext): Promise<Response>;
  pushEnv(context: RouteContext): Promise<Response>;
  queue(context: RouteContext): Promise<Response>;
  nyx(context: RouteContext): Promise<Response>;
  install(context: RouteContext): Promise<Response>;
}

export function createCliRoutes(config: Config): CliRoutes {
  const setupLimited = rateLimiter(30, 60_000);

  const statePayload = async (context: RouteContext, host: CommissionHost) => {
    const query = context.url.searchParams;
    const port = Number(query.get('port') ?? 0);
    const appStatus = query.get('app') ?? '';
    const tunnelStatus = query.get('tunnel') ?? '';
    const version = query.get('version') ?? '';
    const touched = await touchHost(config, host.id, {
      port: Number.isFinite(port) && port > 0 ? port : undefined,
      appStatus: appStatus && appStatus !== 'unknown' ? appStatus : undefined,
      tunnelStatus:
        tunnelStatus && tunnelStatus !== 'unknown' ? tunnelStatus : undefined,
      version: version || undefined,
    });
    const current = touched ?? host;
    const { config: cfg, exists: configPresent } =
      await commissionConfigStatusFor(config, current.repoId);
    const repo = await repoForHost(config, current);
    const env = cfg.env.map((entry) => ({
      key: entry.key,
      value: entry.value,
    }));
    // `nyx env` reads state without claiming commands, so queued work stays
    // for the agent to pick up on its next poll.
    const commands =
      query.get('consume') === '0'
        ? []
        : await claimCommands(config, current.id);
    const origin = cliOrigin(config, context);
    const hostnames = cfg.domains
      .filter((entry) => entry.status === 'active')
      .map((entry) => entry.hostname);
    return {
      host: hostView(current),
      repo: repo
        ? {
            id: repo.id,
            owner: repo.owner,
            name: repo.name,
            fullName: `${repo.owner}/${repo.name}`,
            defaultBranch: repo.defaultBranch,
          }
        : null,
      config: {
        runCommand: cfg.runCommand,
        installCommand: cfg.installCommand,
        port: cfg.port,
        autoStart: cfg.autoStart,
      },
      service: cfg.service,
      env,
      configPresent,
      tunnel: {
        token: cfg.tunnel?.token ?? '',
        hostnames,
      },
      commands: commands.map((command) => ({
        id: command.id,
        type: command.type,
        args: command.args,
        summary: command.summary,
      })),
      cloneUrl: repo
        ? cloneUrl(context, config, repo.owner, repo.name)
        : `${origin}/git`,
      server: origin,
    };
  };

  return {
    async setup(context) {
      if (setupLimited(context)) {
        throw new HttpError(429, 'Too many setup attempts, try again shortly');
      }
      const body = (context.body ?? {}) as Record<string, unknown>;
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      if (!key) throw new HttpError(400, 'key is required');
      const repoId = await repoForCommissionKeyValue(config, key);
      if (!repoId) {
        throw new HttpError(
          401,
          'That commission key is not valid. Ask the owner for a new key.',
        );
      }
      const data = await readGitData(config);
      const repo = data.repos.find((entry) => entry.id === repoId);
      if (!repo) throw new HttpError(404, 'Commission repository not found');
      const { host, token } = await registerHost(config, repo.id, {
        name: typeof body.name === 'string' ? body.name.trim() : '',
        hostname: typeof body.hostname === 'string' ? body.hostname.trim() : '',
        platform: typeof body.platform === 'string' ? body.platform.trim() : '',
      });
      const cfg = await commissionConfigFor(config, repo.id);
      const url = cloneUrl(context, config, repo.owner, repo.name);
      const env = await envFileFor(config, repo.id);
      if (wantsText(context)) {
        const lines = [
          `TOKEN=${shQuote(token)}`,
          `HOST_ID=${shQuote(host.id)}`,
          `REPO_ID=${shQuote(repo.id)}`,
          `REPO_FULL=${shQuote(`${repo.owner}/${repo.name}`)}`,
          `BRANCH=${shQuote(repo.defaultBranch)}`,
          `CLONE_URL=${shQuote(url)}`,
          `RUN_B64=${shQuote(b64(cfg.runCommand))}`,
          `INSTALL_B64=${shQuote(b64(cfg.installCommand))}`,
          `PORT=${shQuote(String(cfg.port))}`,
          `HOSTING_MODE=${shQuote(cfg.service.mode)}`,
          `SETUP_B64=${shQuote(b64(cfg.service.setupScript))}`,
          `SERVICE_CLI_B64=${shQuote(b64(cfg.service.cli))}`,
          `SERVICE_UNIT_B64=${shQuote(b64(cfg.service.unit))}`,
          `ENV_FILE_B64=${shQuote(b64(cfg.service.envFile))}`,
          ...env.map(
            (entry) =>
              `ENV_ENTRY=${shQuote(`${b64(entry.key)}|${b64(entry.value)}`)}`,
          ),
        ];
        return plainResponse(`${lines.join('\n')}\n`, 201);
      }
      return noStore(
        {
          token,
          host: hostView(host),
          repo: {
            id: repo.id,
            owner: repo.owner,
            name: repo.name,
            defaultBranch: repo.defaultBranch,
          },
          config: {
            runCommand: cfg.runCommand,
            installCommand: cfg.installCommand,
            port: cfg.port,
          },
          service: cfg.service,
          env,
          cloneUrl: url,
        },
        201,
      );
    },

    async state(context) {
      const host = await requireHost(config, context);
      const payload = await statePayload(context, host);
      if (wantsText(context)) {
        const lines = [
          `HOST_ID=${shQuote(payload.host.id)}`,
          `REPO_ID=${shQuote(payload.repo?.id ?? '')}`,
          `REPO_FULL=${shQuote(payload.repo?.fullName ?? '')}`,
          `BRANCH=${shQuote(payload.repo?.defaultBranch ?? 'main')}`,
          `CLONE_URL=${shQuote(payload.cloneUrl)}`,
          `RUN_B64=${shQuote(b64(payload.config.runCommand))}`,
          `INSTALL_B64=${shQuote(b64(payload.config.installCommand))}`,
          `PORT=${shQuote(String(payload.host.port || payload.config.port))}`,
          `HOSTING_MODE=${shQuote(payload.service.mode)}`,
          `SETUP_B64=${shQuote(b64(payload.service.setupScript))}`,
          `SERVICE_CLI_B64=${shQuote(b64(payload.service.cli))}`,
          `SERVICE_UNIT_B64=${shQuote(b64(payload.service.unit))}`,
          `ENV_FILE_B64=${shQuote(b64(payload.service.envFile))}`,
          `TUNNEL_B64=${shQuote(b64(payload.tunnel.token))}`,
          `HOSTNAMES_B64=${shQuote(b64(payload.tunnel.hostnames.join(', ')))}`,
          `CONFIG_PRESENT=${shQuote(payload.configPresent ? '1' : '0')}`,
          ...payload.env.map(
            (entry) =>
              `ENV_ENTRY=${shQuote(`${b64(entry.key)}|${b64(entry.value)}`)}`,
          ),
          ...payload.commands.map((command) => {
            const args = [command.args[0] ?? '', command.args[1] ?? ''].map(
              (value) => (value ? b64(value) : '-'),
            );
            return `COMMAND ${command.id} ${command.type} ${args[0]} ${args[1]}`;
          }),
          'STATE_OK=1',
        ];
        return plainResponse(`${lines.join('\n')}\n`);
      }
      return noStore(payload);
    },

    async result(context) {
      const host = await requireHost(config, context);
      let id: string;
      let ok: boolean;
      let output: string;
      if (typeof context.body === 'string') {
        const lines = context.body.replace(/\r/g, '').split('\n');
        id = (lines[0] ?? '').trim();
        const status = (lines[1] ?? '').trim().toLowerCase();
        ok = status === 'ok' || status === 'true' || status === '1';
        output = lines.slice(2).join('\n');
      } else {
        const body = (context.body ?? {}) as Record<string, unknown>;
        id = typeof body.id === 'string' ? body.id.trim() : '';
        ok = body.ok === true || body.status === 'ok';
        output = typeof body.output === 'string' ? body.output : '';
      }
      if (!id) throw new HttpError(400, 'command id is required');
      const command = await completeCommand(config, host.id, {
        id,
        ok,
        output,
      });
      if (!command) throw new HttpError(404, 'Command not found for this host');
      return noStore({ ok: true, command });
    },

    async logs(context) {
      const host = await requireHost(config, context);
      const body = typeof context.body === 'string' ? context.body : '';
      const lines = body.replace(/\r/g, '').split('\n').filter(Boolean);
      const { appendHostLogs } = await import('../commissions.ts');
      await appendHostLogs(config, host.id, lines);
      return noStore({ ok: true, lines: lines.length });
    },

    async pushEnv(context) {
      const host = await requireHost(config, context);
      const encoded =
        typeof context.body === 'string' ? context.body.trim() : '';
      if (!encoded) {
        throw new HttpError(400, 'The env file content is required');
      }
      if (encoded.length > 1_000_000) {
        throw new HttpError(413, 'The env file is too large to push');
      }
      if (!/^[A-Za-z0-9+/=\s]+$/.test(encoded)) {
        throw new HttpError(400, 'The env file must be base64 encoded');
      }
      const content = Buffer.from(encoded, 'base64').toString('utf8');
      const entries = parseCommissionEnvFile(content);
      const result = await replaceCommissionEnv(config, host.repoId, entries);
      if (wantsText(context)) {
        return plainResponse(
          `Pushed ${result.total} environment variable(s) to the site (${result.added} added, ${result.updated} updated, ${result.removed} removed).\n`,
        );
      }
      return noStore({ ok: true, ...result });
    },

    async queue(context) {
      const host = await requireHost(config, context);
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
      const commands = await queueCommand(config, host.repoId, {
        hostId: host.id,
        type,
        args: type === 'run' ? [String(body.command ?? '')] : [],
        summary: `CLI requested ${type}`,
      });
      return noStore({ ok: true, commands }, 201);
    },

    async nyx(context) {
      return new Response(nyxScript(cliOrigin(config, context)), {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    },

    async install(context) {
      return new Response(installScript(cliOrigin(config, context)), {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    },
  };
}

async function repoForCommissionKeyValue(
  config: Config,
  key: string,
): Promise<string | null> {
  const { repoForCommissionKey } = await import('../commissions.ts');
  return repoForCommissionKey(config, key);
}

export { isHostOnline };
