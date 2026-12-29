/**
 * Detect the systemd service design used by most commission projects.
 *
 * The convention is `service/setup.sh` (a safe-to-re-run installer that writes
 * the unit and installs a custom CLI), `service/cli/bin/<name>` (the custom
 * CLI accepting `service start|stop|restart|status|logs`) and
 * `service/<name>.service` (the unit). The CLI template also names the env file
 * the worker reads, such as `.env` or `src/.env`.
 */
import { githubConfigured, listRepoPaths, readFile } from './git-service.ts';

export interface DetectedProjectService {
  setupScript: string;
  cli: string;
  unit: string;
  envFile: string;
}

const SETUP_CANDIDATES = [
  'service/setup.sh',
  'hosting/setup.sh',
  'deploy/setup.sh',
  'deployment/setup.sh',
  'scripts/hosting-setup.sh',
  'scripts/setup.sh',
];

const basename = (value: string): string => value.split('/').pop() ?? value;

const ENV_FILE_DECLARATION =
  /^[ \t]*(?:export[ \t]+)?((?:[A-Z0-9_]+_)?ENV_FILE)=(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#;]+))/gm;

function normalizeEnvFileValue(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  candidate = candidate.replace(/^\$\{[A-Z0-9_]+:[-=]([^}]*)\}$/, '$1');
  candidate = candidate.replace(/^\$\{?[A-Z0-9_]*WORKDIR\}?\//, '');
  candidate = candidate.replace(/^\.\//, '');
  if (
    !candidate ||
    candidate.startsWith('/') ||
    candidate.includes('..') ||
    candidate.length > 300 ||
    /[^A-Za-z0-9._/-]/.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

function detectEnvFile(template: string): string | null {
  let fallback: string | null = null;
  for (const match of template.matchAll(ENV_FILE_DECLARATION)) {
    const name = match[1];
    const value = normalizeEnvFileValue(match[2] ?? match[3] ?? match[4] ?? '');
    if (!value) continue;
    if (name === 'ENV_FILE') return value;
    if (!fallback) fallback = value;
  }
  return fallback;
}

export async function detectProjectService(
  repo: { owner: string; name: string; defaultBranch: string },
  branch?: string,
): Promise<DetectedProjectService> {
  if (!githubConfigured()) {
    throw new Error('GITHUB_TOKEN is not configured');
  }
  const ref = branch || repo.defaultBranch;
  const paths = await listRepoPaths(repo.owner, repo.name, ref);
  const files = new Set(paths);

  let setupScript =
    SETUP_CANDIDATES.find((candidate) => files.has(candidate)) ?? '';
  if (!setupScript) {
    const match = paths.find((path) =>
      /(^|\/)(service|hosting|deploy|deployment)\/setup\.sh$/i.test(path),
    );
    setupScript = match ?? '';
  }

  const cliPaths = paths.filter((path) =>
    /^(service|hosting)\/cli\/bin\/[^/]+$/.test(path),
  );
  const repoLower = repo.name.toLowerCase();
  const cliPath =
    cliPaths.find((path) => basename(path).toLowerCase() === repoLower) ??
    cliPaths.find((path) => basename(path).toLowerCase().includes(repoLower)) ??
    cliPaths[0] ??
    '';
  const cli = cliPath ? basename(cliPath) : '';

  const unitPaths = paths.filter((path) =>
    /^(service|hosting)\/[^/]+\.service$/.test(path),
  );
  const unitPath =
    unitPaths.find(
      (path) =>
        cli && basename(path).toLowerCase() === `${cli.toLowerCase()}.service`,
    ) ??
    unitPaths.find(
      (path) => basename(path).toLowerCase() === `${repoLower}.service`,
    ) ??
    unitPaths[0] ??
    '';
  const unit = unitPath ? basename(unitPath) : '';

  let envFile = '.env';
  if (cliPath) {
    try {
      const template = await readFile(repo.owner, repo.name, cliPath, ref);
      envFile = detectEnvFile(template.content ?? '') ?? '.env';
    } catch {
      // Keep the default env file when the CLI template cannot be read.
    }
  }

  return { setupScript, cli, unit, envFile };
}
