/**
 * Runtime configuration, read once from the environment.
 *
 * Everything has a working default so `node dist-server/server.mjs` runs from a
 * checkout without any setup; the `.env` file on the VM overrides what matters.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  /** Interface to bind. 127.0.0.1 keeps the site behind the tunnel only. */
  host: string;
  port: number;
  /** Repository root; `dist/` and `dist-server/` live under it. */
  root: string;
  distDir: string;
  /** Legacy local data directory, read once by the MongoDB migration. */
  dataDir: string;
  /** MongoDB connection string; all persistent data is stored there. */
  mongoUri: string | null;
  /** Database name override when the URI does not name one. */
  mongoDb: string | null;
  /** Origins allowed to call the API cross-origin. Empty means "any origin". */
  allowedOrigins: string[];
  /** Default freshness for cached API responses. */
  defaultTtlMs: number;
  /** How long a stale response may be served while it refreshes. */
  staleTtlMs: number;
  /** Largest response body kept in the cache, and largest request body read. */
  maxBodyBytes: number;
  /** Public base for invoice links, e.g. https://invoices.nyxen.dev. */
  invoiceOrigin: string | null;
  /** Hostnames that serve the invoice view; `*` matches one label. */
  invoiceHosts: string[];
  /** Public base of the browser studio, e.g. https://stream.nyxen.dev. */
  streamOrigin: string | null;
  /** Domain the mailboxes use, e.g. nyxen.dev. */
  emailDomain: string;
  /** Public base of the mail page, e.g. https://email.nyxen.dev. */
  emailOrigin: string | null;
  /** Hostnames that serve the mail subdomain; `*` matches one label. */
  emailHosts: string[];
  /** Public base of the commission git portal, e.g. https://git.nyxen.dev. */
  gitOrigin: string | null;
  /** Hostnames that serve the git subdomain; `*` matches one label. */
  gitHosts: string[];
  /** Largest git push or fetch body relayed to GitHub, in bytes. */
  maxGitBodyBytes: number;
  /** Public base of the MCP server, e.g. https://mcp.nyxen.dev. */
  mcpOrigin: string | null;
  /** Hostnames that serve the MCP server; `*` matches one label. */
  mcpHosts: string[];
  /** Public base of the site, e.g. https://nyxen.dev. */
  publicUrl: string | null;
}

const here = path.dirname(fileURLToPath(import.meta.url));
// dist-server/server.mjs -> dist-server -> repo root.
const defaultRoot = path.resolve(here, '..');

const number = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

const hostnameOf = (value: string): string =>
  value
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    ?.toLowerCase() ?? '';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const root = env.APP_ROOT ? path.resolve(env.APP_ROOT) : defaultRoot;
  const invoiceOriginInput = env.INVOICE_ORIGIN?.trim() ?? '';
  const invoiceOrigin = invoiceOriginInput
    ? invoiceOriginInput.startsWith('http')
      ? invoiceOriginInput.replace(/\/+$/, '')
      : `https://${invoiceOriginInput.replace(/\/+$/, '')}`
    : null;
  const invoiceHosts = list(env.INVOICE_HOSTS).map(hostnameOf);
  if (!invoiceHosts.length && invoiceOrigin) {
    invoiceHosts.push(hostnameOf(invoiceOrigin));
  }
  const streamInput = env.STREAM_ORIGIN?.trim() ?? '';
  const streamOrigin = streamInput
    ? streamInput.startsWith('http')
      ? streamInput.replace(/\/+$/, '')
      : `https://${streamInput.replace(/\/+$/, '')}`
    : null;
  const emailDomain = (env.EMAIL_DOMAIN?.trim() || 'nyxen.dev')
    .replace(/^@/, '')
    .toLowerCase();
  const emailInput = env.EMAIL_ORIGIN?.trim() ?? '';
  const emailOrigin = emailInput
    ? emailInput.startsWith('http')
      ? emailInput.replace(/\/+$/, '')
      : `https://${emailInput.replace(/\/+$/, '')}`
    : null;
  const emailHosts = list(env.EMAIL_HOSTS).map(hostnameOf);
  if (!emailHosts.length && emailOrigin) {
    emailHosts.push(hostnameOf(emailOrigin));
  }
  const gitInput = env.GIT_ORIGIN?.trim() ?? '';
  const gitOrigin = gitInput
    ? gitInput.startsWith('http')
      ? gitInput.replace(/\/+$/, '')
      : `https://${gitInput.replace(/\/+$/, '')}`
    : null;
  const gitHosts = list(env.GIT_HOSTS).map(hostnameOf);
  if (!gitHosts.length && gitOrigin) {
    gitHosts.push(hostnameOf(gitOrigin));
  }
  const mcpInput = env.MCP_ORIGIN?.trim() ?? '';
  const mcpOrigin = mcpInput
    ? mcpInput.startsWith('http')
      ? mcpInput.replace(/\/+$/, '')
      : `https://${mcpInput.replace(/\/+$/, '')}`
    : null;
  const mcpHosts = list(env.MCP_HOSTS).map(hostnameOf);
  if (!mcpHosts.length && mcpOrigin) {
    mcpHosts.push(hostnameOf(mcpOrigin));
  }
  const publicInput = env.PUBLIC_URL?.trim() ?? '';
  const publicUrl = publicInput
    ? publicInput.startsWith('http')
      ? publicInput.replace(/\/+$/, '')
      : `https://${publicInput.replace(/\/+$/, '')}`
    : null;

  return {
    host: env.HOST ?? '127.0.0.1',
    port: number(env.PORT, 8787),
    root,
    distDir: env.DIST_DIR
      ? path.resolve(env.DIST_DIR)
      : path.join(root, 'dist'),
    dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : '/var/lib/nyxen',
    mongoUri: env.MONGODB_URI?.trim() || null,
    mongoDb: env.MONGODB_DB?.trim() || null,
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    defaultTtlMs: number(env.CACHE_TTL_SECONDS, 60) * 1000,
    staleTtlMs: number(env.STALE_TTL_SECONDS, 6 * 60 * 60) * 1000,
    maxBodyBytes: number(env.MAX_BODY_BYTES, 4_000_000),
    invoiceOrigin,
    invoiceHosts,
    streamOrigin,
    emailDomain,
    emailOrigin,
    emailHosts,
    gitOrigin,
    gitHosts,
    maxGitBodyBytes: number(env.GIT_MAX_BODY_BYTES, 50_000_000),
    mcpOrigin,
    mcpHosts,
    publicUrl,
  };
}
