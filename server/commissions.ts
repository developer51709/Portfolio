/**
 * Commission hosting data: per-repository runtime settings, environment
 * variables, setup keys, connected hosts (the `nyx` CLI agents), their logs
 * and the command queue used to control them remotely.
 *
 * Like the rest of the site's data this lives in MongoDB through `JsonStore`,
 * so a restart keeps every host, key and queued command.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import type { Config } from './config.ts';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';
import { readGitData } from './git.ts';

export interface CommissionEnvVar {
  id: string;
  key: string;
  value: string;
  secret: boolean;
  updatedAt: string;
}

export interface CommissionKey {
  hash: string;
  hint: string;
  createdAt: string;
}

export interface CommissionTunnel {
  tunnelId: string;
  tunnelName: string;
  token: string;
  createdAt: string;
}

export type CommissionDomainStatus = 'pending-ns' | 'active';

export interface CommissionDomain {
  id: string;
  /** Zone apex the client owns, e.g. `example.com`. */
  domain: string;
  /** Label in front of the apex, empty for the apex itself. */
  subdomain: string;
  /** Full hostname routed through the tunnel, e.g. `app.example.com`. */
  hostname: string;
  zoneId: string;
  status: CommissionDomainStatus;
  nameservers: string[];
  tunnelId: string;
  dnsRecordId: string;
  createdAt: string;
  error: string;
}

export const HOSTING_MODES = ['auto', 'command', 'systemd'] as const;
export type CommissionHostingMode = (typeof HOSTING_MODES)[number];

/**
 * How a host runs the project. `command` is the legacy nohup process.
 * `systemd` runs the repository's hosting setup script and controls the
 * worker through its custom CLI or systemd. `auto` picks `systemd` when the
 * checkout has a hosting setup script, custom CLI or unit.
 */
export interface CommissionServiceConfig {
  mode: CommissionHostingMode;
  /** Repository-relative hosting setup script; empty searches known paths. */
  setupScript: string;
  /** Custom CLI installed by the setup script, e.g. `niko` or `nyxen`. */
  cli: string;
  /** Systemd unit used when no custom CLI is set, e.g. `niko.service`. */
  unit: string;
  /** Repository-relative environment file the app reads, e.g. `.env`. */
  envFile: string;
}

export interface CommissionConfig {
  repoId: string;
  runCommand: string;
  installCommand: string;
  port: number;
  autoStart: boolean;
  service: CommissionServiceConfig;
  env: CommissionEnvVar[];
  key: CommissionKey | null;
  tunnel: CommissionTunnel | null;
  domains: CommissionDomain[];
  updatedAt: string;
}

export interface CommissionHost {
  id: string;
  repoId: string;
  name: string;
  hostname: string;
  platform: string;
  tokenHash: string;
  tokenHint: string;
  port: number;
  appStatus: string;
  tunnelStatus: string;
  version: string;
  createdAt: string;
  lastSeen: string;
  logs: Array<{ at: string; line: string }>;
}

export const COMMAND_TYPES = [
  'update',
  'restart',
  'start',
  'stop',
  'run',
  'write_file',
  'read_file',
  'logs',
  'tunnel',
  'env',
  'setup_service',
] as const;

export type CommandType = (typeof COMMAND_TYPES)[number];

export interface CommissionCommand {
  id: string;
  repoId: string;
  hostId: string;
  type: CommandType;
  /** Positional string fields: e.g. `[path, content]` for write_file. */
  args: string[];
  summary: string;
  status: 'pending' | 'sent' | 'done' | 'failed';
  output: string;
  createdAt: string;
  sentAt: string;
  completedAt: string;
}

export interface CommissionData {
  configs: CommissionConfig[];
  hosts: CommissionHost[];
  commands: CommissionCommand[];
}

const MAX_LOGS = 400;
const MAX_COMMANDS = 120;
const ONLINE_WINDOW_MS = 45_000;

const stores = new Map<string, JsonStore<CommissionData>>();

const defaults = (): CommissionData => ({
  configs: [],
  hosts: [],
  commands: [],
});

const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const tokenHint = (token: string): string =>
  `${token.slice(0, 10)}…${token.slice(-4)}`;

function storeFor(config: Config): JsonStore<CommissionData> {
  let store = stores.get(config.dataDir);
  if (!store) {
    store = new JsonStore<CommissionData>(
      path.join(config.dataDir, 'commissions.json'),
      defaults(),
    );
    stores.set(config.dataDir, store);
  }
  return store;
}

export function emptyServiceConfig(): CommissionServiceConfig {
  return {
    mode: 'auto',
    setupScript: 'service/setup.sh',
    cli: '',
    unit: '',
    envFile: '.env',
  };
}

function normalizeStoredEnvFile(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/^\.\//, '');
  if (
    normalized.length > 300 ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /[\0\\`$@{}]/.test(normalized) ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    return null;
  }
  return trimmed;
}

function normalizeServiceConfig(raw: unknown): CommissionServiceConfig {
  const base = emptyServiceConfig();
  if (!raw || typeof raw !== 'object') return base;
  const value = raw as Partial<CommissionServiceConfig>;
  const mode = HOSTING_MODES.includes(value.mode as CommissionHostingMode)
    ? (value.mode as CommissionHostingMode)
    : base.mode;
  return {
    mode,
    setupScript:
      typeof value.setupScript === 'string'
        ? value.setupScript.trim()
        : base.setupScript,
    cli: typeof value.cli === 'string' ? value.cli.trim() : base.cli,
    unit: typeof value.unit === 'string' ? value.unit.trim() : base.unit,
    envFile: normalizeStoredEnvFile(value.envFile) ?? base.envFile,
  };
}

function emptyConfig(repoId: string): CommissionConfig {
  return {
    repoId,
    runCommand: 'npm start',
    installCommand: 'npm install',
    port: 3000,
    autoStart: true,
    service: emptyServiceConfig(),
    env: [],
    key: null,
    tunnel: null,
    domains: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeConfig(raw: Partial<CommissionConfig>): CommissionConfig {
  const base = emptyConfig(raw.repoId ?? '');
  return {
    ...base,
    ...raw,
    runCommand:
      typeof raw.runCommand === 'string' ? raw.runCommand : base.runCommand,
    installCommand:
      typeof raw.installCommand === 'string'
        ? raw.installCommand
        : base.installCommand,
    port:
      typeof raw.port === 'number' && Number.isFinite(raw.port)
        ? raw.port
        : base.port,
    autoStart: raw.autoStart !== false,
    service: normalizeServiceConfig(raw.service),
    env: Array.isArray(raw.env) ? raw.env : [],
    key: raw.key ?? null,
    tunnel: raw.tunnel ?? null,
    domains: Array.isArray(raw.domains) ? raw.domains : [],
  };
}

function normalize(data: Partial<CommissionData>): CommissionData {
  return {
    configs: Array.isArray(data.configs)
      ? data.configs
          .filter((entry): entry is CommissionConfig => Boolean(entry?.repoId))
          .map((entry) => normalizeConfig(entry))
      : [],
    hosts: Array.isArray(data.hosts)
      ? data.hosts.filter((entry): entry is CommissionHost =>
          Boolean(entry?.id),
        )
      : [],
    commands: Array.isArray(data.commands)
      ? data.commands.filter((entry): entry is CommissionCommand =>
          Boolean(entry?.id),
        )
      : [],
  };
}

export async function readCommissionData(
  config: Config,
): Promise<CommissionData> {
  // Commission data must fail loudly on database errors. Returning defaults
  // here would make hosts see empty env/tunnel settings and erase their setup.
  return normalize(await storeFor(config).readStrict());
}

async function updateCommissionData(
  config: Config,
  change: (current: CommissionData) => CommissionData,
): Promise<CommissionData> {
  return normalize(
    await storeFor(config).update((current) => change(normalize(current))),
  );
}

/** The config for a repo, created with defaults when it does not exist yet. */
export async function commissionConfigFor(
  config: Config,
  repoId: string,
): Promise<CommissionConfig> {
  const data = await readCommissionData(config);
  return (
    data.configs.find((entry) => entry.repoId === repoId) ?? emptyConfig(repoId)
  );
}

export function configFromData(
  data: CommissionData,
  repoId: string,
): CommissionConfig {
  return (
    data.configs.find((entry) => entry.repoId === repoId) ?? emptyConfig(repoId)
  );
}

/** Saved config for a repo, plus whether it actually exists in the store. */
export async function commissionConfigStatusFor(
  config: Config,
  repoId: string,
): Promise<{ config: CommissionConfig; exists: boolean }> {
  const data = await readCommissionData(config);
  const existing = data.configs.find((entry) => entry.repoId === repoId);
  return existing
    ? { config: existing, exists: true }
    : { config: emptyConfig(repoId), exists: false };
}

async function writeConfig(
  config: Config,
  repoId: string,
  change: (current: CommissionConfig) => CommissionConfig,
): Promise<CommissionConfig> {
  let next: CommissionConfig | null = null;
  await updateCommissionData(config, (current) => {
    const existing =
      current.configs.find((entry) => entry.repoId === repoId) ??
      emptyConfig(repoId);
    next = { ...change(existing), repoId, updatedAt: new Date().toISOString() };
    const configs = current.configs.some((entry) => entry.repoId === repoId)
      ? current.configs.map((entry) =>
          entry.repoId === repoId ? (next as CommissionConfig) : entry,
        )
      : [...current.configs, next as CommissionConfig];
    return { ...current, configs };
  });
  if (!next) throw new HttpError(500, 'Commission config could not be stored');
  return next;
}

/** Low-level config update used by the hosting module for tunnel/domain fields. */
export async function commissionDomains(
  config: Config,
  repoId: string,
  change: (current: CommissionConfig) => CommissionConfig,
): Promise<CommissionConfig> {
  return writeConfig(config, repoId, change);
}

export async function updateCommissionConfig(
  config: Config,
  repoId: string,
  patch: Record<string, unknown>,
): Promise<CommissionConfig> {
  return writeConfig(config, repoId, (current) => {
    const next = { ...current };
    if (patch.runCommand !== undefined) {
      const value = String(patch.runCommand).trim();
      if (value.length > 400) {
        throw new HttpError(400, 'runCommand is longer than 400 characters');
      }
      next.runCommand = value;
    }
    if (patch.installCommand !== undefined) {
      const value = String(patch.installCommand).trim();
      if (value.length > 400) {
        throw new HttpError(
          400,
          'installCommand is longer than 400 characters',
        );
      }
      next.installCommand = value;
    }
    if (patch.port !== undefined) {
      const port = Number(patch.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new HttpError(400, 'port must be a number from 1 to 65535');
      }
      next.port = port;
    }
    if (patch.autoStart !== undefined)
      next.autoStart = patch.autoStart !== false;
    const service = { ...current.service };
    const modeValue = patch.hostingMode ?? patch.serviceMode ?? patch.mode;
    if (modeValue !== undefined) {
      const mode = String(modeValue).trim().toLowerCase();
      if (!HOSTING_MODES.includes(mode as CommissionHostingMode)) {
        throw new HttpError(
          400,
          'hostingMode must be auto, command or systemd',
        );
      }
      service.mode = mode as CommissionHostingMode;
    }
    const scriptValue =
      patch.serviceSetupScript ?? patch.setupScript ?? patch.hostingSetupScript;
    if (scriptValue !== undefined) {
      service.setupScript = validateRelativePathValue(
        scriptValue,
        'serviceSetupScript',
      );
    }
    const cliValue = patch.serviceCli ?? patch.cli ?? patch.serviceCliCommand;
    if (cliValue !== undefined) {
      service.cli = validateServiceCliValue(cliValue);
    }
    const unitValue = patch.serviceUnit ?? patch.unit ?? patch.systemdUnit;
    if (unitValue !== undefined) {
      service.unit = validateServiceUnitValue(unitValue);
    }
    const envFileValue = patch.envFile ?? patch.serviceEnvFile;
    if (envFileValue !== undefined) {
      const value = validateRelativePathValue(envFileValue, 'envFile');
      service.envFile = value || '.env';
    }
    next.service = service;
    return next;
  });
}

function validateRelativePathValue(value: unknown, field: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const normalized = raw.replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  if (normalized.length > 300) {
    throw new HttpError(400, `${field} is longer than 300 characters`);
  }
  if (
    raw.startsWith('/') ||
    raw.startsWith('\\') ||
    /[\0\\`$@{}]/.test(normalized) ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new HttpError(
      400,
      `${field} must be a relative path inside the repository`,
    );
  }
  return normalized;
}

function validateServiceCliValue(value: unknown): string {
  const cli = String(value ?? '').trim();
  if (!cli) return '';
  if (
    cli.length > 120 ||
    !/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(cli) ||
    cli.includes('..')
  ) {
    throw new HttpError(
      400,
      'serviceCli must be a command name like niko, or a relative path inside the repository',
    );
  }
  return cli;
}

function validateServiceUnitValue(value: unknown): string {
  const unit = String(value ?? '').trim();
  if (!unit) return '';
  if (unit.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9@_.:-]*$/.test(unit)) {
    throw new HttpError(
      400,
      'serviceUnit must be a systemd unit name like niko.service',
    );
  }
  return unit;
}

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

function parseCommissionEnvInput(input: Record<string, unknown>): {
  key: string;
  value: string;
  secret: boolean;
} {
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  if (!key || !ENV_KEY_PATTERN.test(key)) {
    throw new HttpError(
      400,
      'Environment keys use letters, numbers and underscores, and cannot start with a number',
    );
  }
  const value = input.value === undefined ? '' : String(input.value);
  if (value.length > 8000) {
    throw new HttpError(
      400,
      'Environment values are limited to 8000 characters',
    );
  }
  return { key, value, secret: input.secret !== false };
}

export async function setCommissionEnv(
  config: Config,
  repoId: string,
  input: Record<string, unknown>,
): Promise<CommissionEnvVar> {
  const parsed = parseCommissionEnvInput(input);
  const entry: CommissionEnvVar = {
    id: `env_${randomBytes(4).toString('hex')}`,
    ...parsed,
    updatedAt: new Date().toISOString(),
  };
  let result: CommissionEnvVar | null = null;
  await writeConfig(config, repoId, (current) => {
    const existing = current.env.find((item) => item.key === parsed.key);
    const next = existing ? { ...entry, id: existing.id } : entry;
    result = next;
    return {
      ...current,
      env: existing
        ? current.env.map((item) => (item.key === parsed.key ? next : item))
        : [...current.env, next],
    };
  });
  if (!result)
    throw new HttpError(500, 'Environment variable could not be stored');
  return result;
}

export async function updateCommissionEnv(
  config: Config,
  repoId: string,
  envId: string,
  input: Record<string, unknown>,
): Promise<CommissionEnvVar> {
  let result: CommissionEnvVar | null = null;
  await writeConfig(config, repoId, (current) => {
    const existing = current.env.find((item) => item.id === envId);
    if (!existing) {
      throw new HttpError(404, 'Environment variable not found');
    }
    const parsed = parseCommissionEnvInput(input);
    if (
      current.env.some((item) => item.id !== envId && item.key === parsed.key)
    ) {
      throw new HttpError(
        409,
        `Environment variable ${parsed.key} already exists`,
      );
    }
    const next: CommissionEnvVar = {
      id: existing.id,
      ...parsed,
      updatedAt: new Date().toISOString(),
    };
    result = next;
    return {
      ...current,
      env: current.env.map((item) => (item.id === envId ? next : item)),
    };
  });
  if (!result)
    throw new HttpError(500, 'Environment variable could not be stored');
  return result;
}

export interface CommissionEnvPushResult {
  total: number;
  added: number;
  updated: number;
  removed: number;
}

/** Replace the stored env vars with values read from a host env file. */
export async function replaceCommissionEnv(
  config: Config,
  repoId: string,
  entries: Array<{ key: string; value: string }>,
): Promise<CommissionEnvPushResult> {
  const parsed = new Map<string, string>();
  for (const entry of entries) {
    const input = parseCommissionEnvInput({
      key: entry.key,
      value: entry.value,
      secret: false,
    });
    parsed.set(input.key, input.value);
  }
  if (parsed.size === 0) {
    throw new HttpError(400, 'The env file has no variables to push');
  }
  let result: CommissionEnvPushResult | null = null;
  await writeConfig(config, repoId, (current) => {
    const now = new Date().toISOString();
    const existingByKey = new Map(current.env.map((item) => [item.key, item]));
    let added = 0;
    let updated = 0;
    const env: CommissionEnvVar[] = [];
    for (const [key, value] of parsed) {
      const existing = existingByKey.get(key);
      if (existing) {
        const changed = existing.value !== value;
        if (changed) updated += 1;
        env.push(changed ? { ...existing, value, updatedAt: now } : existing);
      } else {
        added += 1;
        env.push({
          id: `env_${randomBytes(4).toString('hex')}`,
          key,
          value,
          secret: true,
          updatedAt: now,
        });
      }
    }
    const removed = current.env.filter((item) => !parsed.has(item.key)).length;
    result = { total: env.length, added, updated, removed };
    return { ...current, env };
  });
  if (!result)
    throw new HttpError(500, 'Environment variables could not be stored');
  return result;
}

/**
 * Read a .env file into key/value pairs. Supports comments, `export`, quoted
 * values, backslash escapes, and the shell-style quoted values written by nyx.
 */
export function parseCommissionEnvFile(
  content: string,
): Array<{ key: string; value: string }> {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const entries: Array<{ key: string; value: string }> = [];
  const n = text.length;
  let i = 0;
  const lineAt = (index: number): number =>
    text.slice(0, index).split('\n').length;
  const skipLine = (): void => {
    while (i < n && text[i] !== '\n') i += 1;
    if (i < n) i += 1;
  };
  while (i < n) {
    while (i < n && (text[i] === ' ' || text[i] === '\t')) i += 1;
    if (i >= n) break;
    if (text[i] === '\n') {
      i += 1;
      continue;
    }
    if (text[i] === '#') {
      skipLine();
      continue;
    }
    if (text.startsWith('export', i) && /[ \t]/.test(text[i + 6] ?? '')) {
      i += 6;
      while (i < n && (text[i] === ' ' || text[i] === '\t')) i += 1;
    }
    const keyStart = i;
    while (i < n && /[A-Za-z0-9_]/.test(text[i] ?? '')) i += 1;
    const key = text.slice(keyStart, i);
    if (!key || !ENV_KEY_PATTERN.test(key)) {
      throw new HttpError(
        400,
        `Invalid env line ${lineAt(i)}: expected KEY=VALUE`,
      );
    }
    while (i < n && (text[i] === ' ' || text[i] === '\t')) i += 1;
    if (text[i] !== '=') {
      throw new HttpError(
        400,
        `Invalid env line ${lineAt(i)}: ${key} has no value`,
      );
    }
    i += 1;
    while (i < n && (text[i] === ' ' || text[i] === '\t')) i += 1;
    let value = '';
    let quote: "'" | '"' | null = null;
    while (i < n) {
      const char = text[i] ?? '';
      if (quote === "'") {
        if (char === "'") {
          quote = null;
          i += 1;
        } else {
          value += char;
          i += 1;
        }
        continue;
      }
      if (quote === '"') {
        if (char === '"') {
          quote = null;
          i += 1;
        } else if (char === '\\' && i + 1 < n) {
          const escaped = text[i + 1] ?? '';
          const replacement: Record<string, string> = {
            n: '\n',
            r: '\r',
            t: '\t',
            '"': '"',
            '\\': '\\',
            "'": "'",
            $: '$',
            '`': '`',
          };
          value += replacement[escaped] ?? escaped;
          i += 2;
        } else {
          value += char;
          i += 1;
        }
        continue;
      }
      if (char === "'" || char === '"') {
        quote = char;
        i += 1;
        continue;
      }
      if (char === '\\' && i + 1 < n) {
        if (text[i + 1] === '\n') {
          i += 2;
          continue;
        }
        value += text[i + 1];
        i += 2;
        continue;
      }
      if (char === '\n') {
        i += 1;
        break;
      }
      if (
        char === '#' &&
        (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')
      ) {
        skipLine();
        break;
      }
      if (char === ' ' || char === '\t') {
        let j = i;
        while (j < n && (text[j] === ' ' || text[j] === '\t')) j += 1;
        if (j >= n || text[j] === '\n' || text[j] === '#') {
          i = j;
          if (i < n && text[i] === '#') skipLine();
          else if (i < n && text[i] === '\n') i += 1;
          break;
        }
        value += text.slice(i, j);
        i = j;
        continue;
      }
      value += char;
      i += 1;
    }
    if (quote) {
      throw new HttpError(
        400,
        `Invalid env line ${lineAt(keyStart)}: unclosed ${quote} quote`,
      );
    }
    entries.push({ key, value });
  }
  return entries;
}

export async function removeCommissionEnv(
  config: Config,
  repoId: string,
  envId: string,
): Promise<void> {
  await writeConfig(config, repoId, (current) => {
    const env = current.env.filter((item) => item.id !== envId);
    if (env.length === current.env.length) {
      throw new HttpError(404, 'Environment variable not found');
    }
    return { ...current, env };
  });
}

/** Create or rotate the setup key a client pastes into `nyx setup`. */
export async function rotateCommissionKey(
  config: Config,
  repoId: string,
): Promise<{ key: string; info: CommissionKey }> {
  const key = `nyxck_${randomBytes(24).toString('hex')}`;
  const info: CommissionKey = {
    hash: hashToken(key),
    hint: tokenHint(key),
    createdAt: new Date().toISOString(),
  };
  await writeConfig(config, repoId, (current) => ({ ...current, key: info }));
  return { key, info };
}

export async function revokeCommissionKey(
  config: Config,
  repoId: string,
): Promise<void> {
  await writeConfig(config, repoId, (current) => ({ ...current, key: null }));
}

export function keyInfo(config: CommissionConfig): {
  configured: boolean;
  hint: string;
  createdAt: string;
} {
  return config.key
    ? {
        configured: true,
        hint: config.key.hint,
        createdAt: config.key.createdAt,
      }
    : { configured: false, hint: '', createdAt: '' };
}

/** The repo id behind a commission setup key, or null. */
export async function repoForCommissionKey(
  config: Config,
  key: string,
): Promise<string | null> {
  if (!key.startsWith('nyxck_')) return null;
  const data = await readCommissionData(config);
  const candidate = Buffer.from(hashToken(key), 'hex');
  for (const entry of data.configs) {
    if (!entry.key) continue;
    const stored = Buffer.from(entry.key.hash, 'hex');
    if (
      stored.length === candidate.length &&
      timingSafeEqual(stored, candidate)
    ) {
      return entry.repoId;
    }
  }
  return null;
}

/** Register a CLI host for a repo and mint its long-lived host token. */
export async function registerHost(
  config: Config,
  repoId: string,
  input: { name: string; hostname: string; platform: string; port?: number },
): Promise<{ host: CommissionHost; token: string }> {
  const token = `nyxh_${randomBytes(24).toString('hex')}`;
  const now = new Date().toISOString();
  const host: CommissionHost = {
    id: `h_${randomBytes(6).toString('hex')}`,
    repoId,
    name: (input.name || input.hostname || 'host').slice(0, 80),
    hostname: (input.hostname || '').slice(0, 120),
    platform: (input.platform || '').slice(0, 120),
    tokenHash: hashToken(token),
    tokenHint: tokenHint(token),
    port: input.port && Number.isFinite(input.port) ? input.port : 0,
    appStatus: 'starting',
    tunnelStatus: 'off',
    version: '',
    createdAt: now,
    lastSeen: now,
    logs: [],
  };
  await updateCommissionData(config, (current) => ({
    ...current,
    hosts: [...current.hosts, host],
  }));
  return { host, token };
}

export async function hostForToken(
  config: Config,
  token: string,
): Promise<CommissionHost | null> {
  if (!token.startsWith('nyxh_')) return null;
  const data = await readCommissionData(config);
  const candidate = Buffer.from(hashToken(token), 'hex');
  for (const host of data.hosts) {
    const stored = Buffer.from(host.tokenHash, 'hex');
    if (
      stored.length === candidate.length &&
      timingSafeEqual(stored, candidate)
    ) {
      return host;
    }
  }
  return null;
}

export async function touchHost(
  config: Config,
  hostId: string,
  patch: {
    port?: number;
    appStatus?: string;
    tunnelStatus?: string;
    version?: string;
  },
): Promise<CommissionHost | null> {
  let updated: CommissionHost | null = null;
  await updateCommissionData(config, (current) => ({
    ...current,
    hosts: current.hosts.map((host) => {
      if (host.id !== hostId) return host;
      updated = {
        ...host,
        lastSeen: new Date().toISOString(),
        port:
          patch.port && Number.isFinite(patch.port) && patch.port > 0
            ? patch.port
            : host.port,
        appStatus: patch.appStatus
          ? patch.appStatus.slice(0, 40)
          : host.appStatus,
        tunnelStatus: patch.tunnelStatus
          ? patch.tunnelStatus.slice(0, 40)
          : host.tunnelStatus,
        version: patch.version ? patch.version.slice(0, 40) : host.version,
      };
      return updated;
    }),
  }));
  return updated;
}

export async function appendHostLogs(
  config: Config,
  hostId: string,
  lines: string[],
): Promise<void> {
  const clean = lines
    .map((line) => line.replace(/\r/g, '').slice(0, 2000))
    .filter(Boolean)
    .slice(-120);
  if (clean.length === 0) return;
  const now = new Date().toISOString();
  await updateCommissionData(config, (current) => ({
    ...current,
    hosts: current.hosts.map((host) =>
      host.id === hostId
        ? {
            ...host,
            logs: [
              ...host.logs,
              ...clean.map((line) => ({ at: now, line })),
            ].slice(-MAX_LOGS),
          }
        : host,
    ),
  }));
}

export function isHostOnline(host: CommissionHost): boolean {
  const seen = Date.parse(host.lastSeen);
  return Number.isFinite(seen) && Date.now() - seen < ONLINE_WINDOW_MS;
}

/** Queue a command for one host, or for every host of the repo. */
export async function queueCommand(
  config: Config,
  repoId: string,
  input: {
    hostId?: string;
    type: CommandType;
    args?: string[];
    summary?: string;
  },
): Promise<CommissionCommand[]> {
  const data = await readCommissionData(config);
  const hosts = data.hosts.filter((host) => host.repoId === repoId);
  const targets = input.hostId
    ? hosts.filter((host) => host.id === input.hostId)
    : hosts;
  if (input.hostId && targets.length === 0) {
    throw new HttpError(404, 'Host not found for this repository');
  }
  if (targets.length === 0) {
    throw new HttpError(
      400,
      'No host has registered for this repository yet. Run `nyx setup` on the client machine first.',
    );
  }
  const now = new Date().toISOString();
  const created: CommissionCommand[] = targets.map((host) => ({
    id: `cmd_${randomBytes(6).toString('hex')}`,
    repoId,
    hostId: host.id,
    type: input.type,
    args: (input.args ?? []).map((value) => String(value)).slice(0, 4),
    summary: (input.summary ?? input.type).slice(0, 300),
    status: 'pending' as const,
    output: '',
    createdAt: now,
    sentAt: '',
    completedAt: '',
  }));
  await updateCommissionData(config, (current) => ({
    ...current,
    commands: [...created, ...current.commands].slice(0, MAX_COMMANDS),
  }));
  return created;
}

/** Commands waiting for this host; they are marked sent in the same write. */
export async function claimCommands(
  config: Config,
  hostId: string,
): Promise<CommissionCommand[]> {
  const data = await readCommissionData(config);
  const now = new Date().toISOString();
  const claimed = data.commands.filter(
    (command) => command.hostId === hostId && command.status === 'pending',
  );
  if (claimed.length === 0) return [];
  const ids = new Set(claimed.map((command) => command.id));
  await updateCommissionData(config, (current) => ({
    ...current,
    commands: current.commands.map((command) =>
      ids.has(command.id)
        ? { ...command, status: 'sent', sentAt: now }
        : command,
    ),
  }));
  return claimed;
}

export async function completeCommand(
  config: Config,
  hostId: string,
  input: { id: string; ok: boolean; output: string },
): Promise<CommissionCommand | null> {
  let found: CommissionCommand | null = null;
  await updateCommissionData(config, (current) => ({
    ...current,
    commands: current.commands.map((command) => {
      if (command.id !== input.id || command.hostId !== hostId) return command;
      found = {
        ...command,
        status: input.ok ? 'done' : 'failed',
        output: input.output.slice(0, 20_000),
        completedAt: new Date().toISOString(),
      };
      return found;
    }),
  }));
  return found;
}

export async function commandForRepo(
  config: Config,
  repoId: string,
  commandId: string,
): Promise<CommissionCommand | null> {
  const data = await readCommissionData(config);
  return (
    data.commands.find(
      (command) => command.repoId === repoId && command.id === commandId,
    ) ?? null
  );
}

/** Public view of a host without its token hash or log buffer. */
export function hostView(host: CommissionHost): {
  id: string;
  repoId: string;
  name: string;
  hostname: string;
  platform: string;
  online: boolean;
  port: number;
  appStatus: string;
  tunnelStatus: string;
  version: string;
  createdAt: string;
  lastSeen: string;
} {
  return {
    id: host.id,
    repoId: host.repoId,
    name: host.name,
    hostname: host.hostname,
    platform: host.platform,
    online: isHostOnline(host),
    port: host.port,
    appStatus: host.appStatus,
    tunnelStatus: host.tunnelStatus,
    version: host.version,
    createdAt: host.createdAt,
    lastSeen: host.lastSeen,
  };
}

/** `/api/cli/state` text block for one host. */
export async function envFileFor(
  config: Config,
  repoId: string,
): Promise<Array<{ key: string; value: string }>> {
  const cfg = await commissionConfigFor(config, repoId);
  return cfg.env.map((entry) => ({ key: entry.key, value: entry.value }));
}

/** The host's repo as the git data knows it, for CLI clone and updates. */
export async function repoForHost(config: Config, host: CommissionHost) {
  const git = await readGitData(config);
  return git.repos.find((repo) => repo.id === host.repoId) ?? null;
}
