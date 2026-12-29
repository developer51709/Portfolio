import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  FaCheck,
  FaCloud,
  FaCodeBranch,
  FaCopy,
  FaEdit,
  FaExchangeAlt,
  FaKey,
  FaPlus,
  FaSave,
  FaServer,
  FaSyncAlt,
  FaTerminal,
  FaTimes,
  FaTrash,
} from 'react-icons/fa';
import type {
  CommissionCommandView,
  CommissionDomainView,
  CommissionEnvView,
  CommissionHostingMode,
  CommissionHostView,
  CommissionServiceView,
  GitDomainSetupResponse,
  GitRepo,
  GitTokenInfo,
} from '../../interfaces/git';
import type { AdminPageProps } from './types';
import { PrimaryButton, Section, api, message } from './ui';

interface AdminCommissionRepo {
  repo: GitRepo;
  runtime: {
    runCommand: string;
    installCommand: string;
    port: number;
    autoStart: boolean;
  };
  service: CommissionServiceView;
  env: CommissionEnvView[];
  key: GitTokenInfo;
  tunnel: { configured: boolean; hostnames: string[] };
  domains: CommissionDomainView[];
  hosts: CommissionHostView[];
  commands: CommissionCommandView[];
}

interface AdminCommissionsState {
  cloudflare: {
    configured: boolean;
    accountId: string;
    valid: boolean;
    error: string;
  };
  cli: { install: string; nyx: string };
  repos: AdminCommissionRepo[];
}

const formatWhen = (iso: string): string => {
  if (!iso) return 'never';
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return new Date(time).toLocaleString();
};

const CommissionsAdminPage = ({ onExpired, notify }: AdminPageProps) => {
  const [data, setData] = useState<AdminCommissionsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState('');

  const [runCommand, setRunCommand] = useState('');
  const [installCommand, setInstallCommand] = useState('');
  const [port, setPort] = useState('3000');
  const [hostingMode, setHostingMode] = useState<CommissionHostingMode>('auto');
  const [serviceSetupScript, setServiceSetupScript] =
    useState('service/setup.sh');
  const [serviceCli, setServiceCli] = useState('');
  const [serviceUnit, setServiceUnit] = useState('');
  const [envFile, setEnvFile] = useState('.env');

  const [envKey, setEnvKey] = useState('');
  const [envValue, setEnvValue] = useState('');
  const [envSecret, setEnvSecret] = useState(true);
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [editEnvKey, setEditEnvKey] = useState('');
  const [editEnvValue, setEditEnvValue] = useState('');
  const [editEnvSecret, setEditEnvSecret] = useState(true);

  const [newKey, setNewKey] = useState<string | null>(null);
  const [domain, setDomain] = useState('');
  const [domainResult, setDomainResult] =
    useState<GitDomainSetupResponse | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [cmdType, setCmdType] = useState<'run' | 'write_file' | 'read_file'>(
    'run',
  );
  const [cmdHost, setCmdHost] = useState('');
  const [cmdCommand, setCmdCommand] = useState('');
  const [cmdPath, setCmdPath] = useState('');
  const [cmdContent, setCmdContent] = useState('');

  const [logHost, setLogHost] = useState<{
    hostName: string;
    logs: Array<{ at: string; line: string }>;
  } | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const state = await api<AdminCommissionsState>(
          '/api/admin/commissions',
        );
        setData(state);
        setSelectedId((current) =>
          state.repos.some((entry) => entry.repo.id === current)
            ? current
            : (state.repos[0]?.repo.id ?? ''),
        );
        setError(null);
      } catch (err) {
        if (!onExpired(err) && !quiet) setError(message(err));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [onExpired],
  );

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 12_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (error) notify('error', error);
  }, [error, notify]);

  const selected =
    data?.repos.find((entry) => entry.repo.id === selectedId) ??
    data?.repos[0] ??
    null;

  useEffect(() => {
    if (!selected) return;
    setRunCommand(selected.runtime.runCommand);
    setInstallCommand(selected.runtime.installCommand);
    setPort(String(selected.runtime.port));
    setHostingMode(selected.service.mode);
    setServiceSetupScript(selected.service.setupScript);
    setServiceCli(selected.service.cli);
    setServiceUnit(selected.service.unit);
    setEnvFile(selected.service.envFile);
    setDomainResult(null);
    setNewKey(null);
    setLogHost(null);
    setCmdHost('');
    setEditingEnvId(null);
    // Only reset the form when a different repository is selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.repo.id]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 1500);
      notify('success', `${label} copied`);
    } catch {
      setError('Could not copy to the clipboard.');
    }
  };

  const run = async (action: () => Promise<void>, quiet = false) => {
    setBusy(true);
    if (!quiet) setError(null);
    try {
      await action();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const saveRuntime = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            runCommand,
            installCommand,
            port: Number(port),
            hostingMode,
            serviceSetupScript,
            serviceCli,
            serviceUnit,
            envFile,
          }),
        },
      );
      await load(true);
      notify('success', 'Runtime settings saved');
    });
  };

  const addEnv = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !envKey.trim()) return;
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/env`,
        {
          method: 'POST',
          body: JSON.stringify({
            key: envKey.trim(),
            value: envValue,
            secret: envSecret,
          }),
        },
      );
      setEnvKey('');
      setEnvValue('');
      setEnvSecret(true);
      await load(true);
      notify('success', 'Environment variable saved');
    });
  };

  const startEditEnv = (entry: CommissionEnvView) => {
    setEditingEnvId(entry.id);
    setEditEnvKey(entry.key);
    setEditEnvValue(entry.value ?? '');
    setEditEnvSecret(entry.secret);
  };

  const saveEnv = async (event: FormEvent, envId: string) => {
    event.preventDefault();
    if (!selected || !editEnvKey.trim()) return;
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/env/${encodeURIComponent(envId)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            key: editEnvKey.trim(),
            value: editEnvValue,
            secret: editEnvSecret,
          }),
        },
      );
      setEditingEnvId(null);
      await load(true);
      notify('success', 'Environment variable updated');
    });
  };

  const removeEnv = async (envId: string, key: string) => {
    if (!selected || !window.confirm(`Delete environment variable ${key}?`)) {
      return;
    }
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/env/${encodeURIComponent(envId)}`,
        { method: 'DELETE' },
      );
      if (editingEnvId === envId) setEditingEnvId(null);
      await load(true);
      notify('success', `${key} deleted`);
    });
  };

  const rotateKey = async () => {
    if (!selected) return;
    await run(async () => {
      const result = await api<{ key: string }>(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/key`,
        { method: 'POST' },
      );
      setNewKey(result.key);
      await load(true);
      notify('success', 'New commission key created');
    });
  };

  const revokeKey = async () => {
    if (
      !selected ||
      !window.confirm(
        'Revoke this commission key? New setups with the old key will fail. Existing hosts keep running.',
      )
    ) {
      return;
    }
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/key`,
        { method: 'DELETE' },
      );
      setNewKey(null);
      await load(true);
      notify('success', 'Commission key revoked');
    });
  };

  const connectDomain = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !domain.trim()) return;
    await run(async () => {
      const result = await api<GitDomainSetupResponse>(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/domain`,
        {
          method: 'POST',
          body: JSON.stringify({
            domain: domain.trim(),
            subdomain: '',
          }),
        },
      );
      setDomainResult(result);
      if (!result.pending) {
        setDomain('');
        notify('success', result.message);
      }
      await load(true);
    });
  };

  const checkDomain = async (entry: { domain: string; subdomain: string }) => {
    if (!selected) return;
    await run(async () => {
      const result = await api<GitDomainSetupResponse>(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/domain`,
        {
          method: 'POST',
          body: JSON.stringify(entry),
        },
      );
      setDomainResult(result);
      if (!result.pending) notify('success', result.message);
      await load(true);
    });
  };

  const removeDomain = async (domainId: string, hostname: string) => {
    if (
      !selected ||
      !window.confirm(
        `Disconnect ${hostname}? Its DNS record and tunnel route are removed.`,
      )
    ) {
      return;
    }
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/domain/${encodeURIComponent(domainId)}`,
        { method: 'DELETE' },
      );
      setDomainResult(null);
      await load(true);
      notify('success', `${hostname} disconnected`);
    });
  };

  const queue = async (
    payload: Record<string, unknown>,
    successText: string,
  ) => {
    if (!selected) return;
    await run(async () => {
      await api(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/commands`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      await load(true);
      notify('success', successText);
    });
  };

  const sendCustomCommand = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    if (cmdType === 'run' && !cmdCommand.trim()) return;
    if (cmdType !== 'run' && !cmdPath.trim()) return;
    const payload: Record<string, unknown> = {
      type: cmdType,
      hostId: cmdHost || undefined,
    };
    if (cmdType === 'run') payload.command = cmdCommand;
    else payload.path = cmdPath;
    if (cmdType === 'write_file') payload.content = cmdContent;
    await queue(payload, `${cmdType} command queued`);
    if (cmdType === 'run') setCmdCommand('');
    if (cmdType === 'write_file') setCmdContent('');
  };

  const viewLogs = async (hostId: string, hostName: string) => {
    if (!selected) return;
    await run(async () => {
      const result = await api<{
        host: CommissionHostView;
        logs: Array<{ at: string; line: string }>;
      }>(
        `/api/admin/commissions/${encodeURIComponent(selected.repo.id)}/hosts/${encodeURIComponent(hostId)}/logs`,
      );
      setLogHost({ hostName, logs: result.logs });
    });
  };

  if (loading && !data) {
    return (
      <div className="h-48 w-full animate-pulse rounded-[28px] bg-tint-strong" />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-5">
      <Section
        icon={<FaCloud className="h-4 w-4" />}
        title="Cloudflare account & nyx CLI"
        description="Commission domains and tunnels are created in this Cloudflare account. Clients install the nyx CLI with the curl command below."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Cloudflare API
            </p>
            <p className="mt-2 flex items-center gap-2 text-sm font-medium text-base-content">
              <span
                className={`h-2 w-2 rounded-full ${
                  data.cloudflare.valid
                    ? 'bg-success'
                    : data.cloudflare.configured
                      ? 'bg-warning'
                      : 'bg-warning'
                }`}
              />
              {data.cloudflare.valid
                ? 'Connected'
                : data.cloudflare.configured
                  ? 'Token check failed'
                  : 'Not configured'}
            </p>
            <p className="mt-1 break-all text-[11px] text-base-content/45">
              {data.cloudflare.configured
                ? data.cloudflare.accountId || 'No account id'
                : 'Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID'}
            </p>
            {data.cloudflare.error && (
              <p className="mt-1 break-words text-[11px] text-warning">
                {data.cloudflare.error}
              </p>
            )}
          </div>
          <div className="rounded-[20px] bg-field p-4 sm:col-span-2">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Client install
            </p>
            <code className="mt-2 block break-all text-[11px] text-base-content/75">
              {data.cli.install}
            </code>
            <button
              type="button"
              onClick={() => void copyText(data.cli.install, 'Install command')}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/65 hover:bg-tint-strong"
            >
              {copied === 'Install command' ? (
                <>
                  <FaCheck className="h-3 w-3 text-success" /> Copied
                </>
              ) : (
                <>
                  <FaCopy className="h-3 w-3" /> Copy
                </>
              )}
            </button>
            <p className="mt-2 text-[11px] leading-relaxed text-base-content/45">
              Then on the client machine:{' '}
              <code>nyx setup &lt;commission-key&gt;</code>. The CLI clones the
              repo, writes the env file, runs the install command and starts the
              app and agent.
            </p>
          </div>
        </div>
      </Section>

      {data.repos.length === 0 ? (
        <div className="rounded-[28px] bg-card p-6 text-center text-sm text-base-content/55">
          Add a commission repository in Git repos first, then come back here to
          configure its runtime, environment variables and domains.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {data.repos.map((entry) => (
              <button
                key={entry.repo.id}
                type="button"
                onClick={() => setSelectedId(entry.repo.id)}
                aria-pressed={entry.repo.id === selected?.repo.id}
                className={`inline-flex h-10 items-center gap-2 rounded-full px-4 text-xs font-semibold transition-colors ${
                  entry.repo.id === selected?.repo.id
                    ? 'bg-primary text-primary-content'
                    : 'bg-card text-base-content/60 hover:bg-tint-strong hover:text-base-content'
                }`}
              >
                <FaCodeBranch className="h-3 w-3" />
                {entry.repo.name}
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    entry.hosts.some((host) => host.online)
                      ? 'bg-success-soft text-success'
                      : 'bg-field text-base-content/45'
                  }`}
                >
                  {entry.hosts.filter((host) => host.online).length}/
                  {entry.hosts.length}
                </span>
              </button>
            ))}
          </div>

          {selected && (
            <>
              <Section
                icon={<FaTerminal className="h-4 w-4" />}
                title={`Runtime settings · ${selected.repo.owner}/${selected.repo.name}`}
                description="The CLI runs these commands on the client machine. The tunnel points at this port."
              >
                <form
                  onSubmit={saveRuntime}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Run command
                    </span>
                    <input
                      value={runCommand}
                      onChange={(event) => setRunCommand(event.target.value)}
                      placeholder="npm start"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Install command
                    </span>
                    <input
                      value={installCommand}
                      onChange={(event) =>
                        setInstallCommand(event.target.value)
                      }
                      placeholder="npm install"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Port
                    </span>
                    <input
                      value={port}
                      onChange={(event) => setPort(event.target.value)}
                      inputMode="numeric"
                      placeholder="3000"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Hosting mode
                    </span>
                    <select
                      value={hostingMode}
                      onChange={(event) =>
                        setHostingMode(
                          event.target.value as CommissionHostingMode,
                        )
                      }
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    >
                      <option value="auto">
                        Auto (use service when the repo has one)
                      </option>
                      <option value="systemd">Systemd service</option>
                      <option value="command">Command (nohup process)</option>
                    </select>
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Hosting setup script
                    </span>
                    <input
                      value={serviceSetupScript}
                      onChange={(event) =>
                        setServiceSetupScript(event.target.value)
                      }
                      placeholder="service/setup.sh"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Custom service CLI
                    </span>
                    <input
                      value={serviceCli}
                      onChange={(event) => setServiceCli(event.target.value)}
                      placeholder="niko"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Systemd unit
                    </span>
                    <input
                      value={serviceUnit}
                      onChange={(event) => setServiceUnit(event.target.value)}
                      placeholder="niko.service"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Worker env file
                    </span>
                    <input
                      value={envFile}
                      onChange={(event) => setEnvFile(event.target.value)}
                      placeholder=".env"
                      className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  </label>
                  <div className="flex items-end gap-2">
                    <PrimaryButton
                      type="submit"
                      disabled={busy}
                      className="h-11"
                    >
                      <FaSave className="h-3 w-3" /> Save runtime
                    </PrimaryButton>
                  </div>
                  <p className="text-[11px] leading-relaxed text-base-content/45 sm:col-span-2">
                    In auto or systemd mode, <code>nyx setup</code> runs the
                    hosting setup script when it exists, writes env to the
                    worker env file, then starts and restarts the worker through{' '}
                    <code>&lt;cli&gt; service start|stop|restart|status</code>{' '}
                    or systemctl. MCP can configure and detect these values with{' '}
                    <code>commission_configure_service</code>.
                  </p>
                </form>
              </Section>

              <Section
                icon={<FaKey className="h-4 w-4" />}
                title="Environment variables"
                description="Edit a variable inline or add a new one. Hosts receive them with their host token, write .env and restart the app. Run `nyx env push` on a host to upload its env file to these stored variables."
              >
                {selected.env.length === 0 ? (
                  <p className="rounded-[16px] bg-field px-3.5 py-3 text-xs text-base-content/45">
                    No environment variables yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selected.env.map((entry) =>
                      editingEnvId === entry.id ? (
                        <form
                          key={entry.id}
                          onSubmit={(event) => void saveEnv(event, entry.id)}
                          className="rounded-[16px] bg-field px-3.5 py-3"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              value={editEnvKey}
                              onChange={(event) =>
                                setEditEnvKey(event.target.value)
                              }
                              aria-label={`Edit key for ${entry.key}`}
                              className="h-9 min-w-0 flex-1 basis-40 rounded-[12px] border-0 bg-row px-3 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                            />
                            <input
                              value={editEnvValue}
                              onChange={(event) =>
                                setEditEnvValue(event.target.value)
                              }
                              aria-label={`Edit value for ${entry.key}`}
                              className="h-9 min-w-0 flex-1 basis-64 rounded-[12px] border-0 bg-row px-3 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                            />
                            <button
                              type="submit"
                              disabled={busy || !editEnvKey.trim()}
                              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-content disabled:opacity-50"
                            >
                              <FaSave className="h-2.5 w-2.5" /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingEnvId(null)}
                              disabled={busy}
                              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-[11px] font-semibold text-base-content/60 hover:bg-tint-strong disabled:opacity-50"
                            >
                              <FaTimes className="h-2.5 w-2.5" /> Cancel
                            </button>
                          </div>
                          <label className="mt-2 flex items-center gap-2 px-1 text-[11px] text-base-content/55">
                            <input
                              type="checkbox"
                              checked={editEnvSecret}
                              onChange={(event) =>
                                setEditEnvSecret(event.target.checked)
                              }
                              className="h-3.5 w-3.5 accent-primary"
                            />
                            Secret value (hide in list views)
                          </label>
                        </form>
                      ) : (
                        <div
                          key={entry.id}
                          className="rounded-[16px] bg-field px-3.5 py-3"
                        >
                          <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <code className="min-w-0 break-all text-xs font-semibold text-base-content/80">
                                  {entry.key}
                                </code>
                                <span className="rounded-full bg-row px-2 py-0.5 text-[10px] font-semibold text-base-content/50">
                                  {entry.secret ? 'secret' : 'plain'}
                                </span>
                              </div>
                              <span className="mt-1 block text-[10px] text-base-content/35">
                                {formatWhen(entry.updatedAt)}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startEditEnv(entry)}
                                disabled={busy}
                                aria-label={`Edit ${entry.key}`}
                                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-base-content/40 hover:bg-primary-soft hover:text-primary disabled:opacity-50"
                              >
                                <FaEdit className="h-2.5 w-2.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void removeEnv(entry.id, entry.key)
                                }
                                disabled={busy}
                                aria-label={`Delete ${entry.key}`}
                                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-base-content/40 hover:bg-error-soft hover:text-error disabled:opacity-50"
                              >
                                <FaTrash className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          </div>
                          <code className="mt-1.5 block break-all text-[11px] leading-relaxed text-base-content/50">
                            {entry.secret && !entry.value
                              ? '••••••••'
                              : entry.value || '(empty)'}
                          </code>
                        </div>
                      ),
                    )}
                  </div>
                )}
                <form
                  onSubmit={addEnv}
                  className="mt-3 grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]"
                >
                  <input
                    value={envKey}
                    onChange={(event) => setEnvKey(event.target.value)}
                    placeholder="KEY_NAME"
                    aria-label="Environment key"
                    className="h-11 min-w-0 rounded-[14px] border-0 bg-field px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                  />
                  <input
                    value={envValue}
                    onChange={(event) => setEnvValue(event.target.value)}
                    placeholder="Value"
                    aria-label="Environment value"
                    className="h-11 min-w-0 rounded-[14px] border-0 bg-field px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                  />
                  <button
                    type="submit"
                    disabled={busy || !envKey.trim()}
                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content disabled:opacity-50"
                  >
                    <FaPlus className="h-3 w-3" /> Add
                  </button>
                  <label className="flex items-center gap-2 px-1 text-[11px] text-base-content/55 sm:col-span-3">
                    <input
                      type="checkbox"
                      checked={envSecret}
                      onChange={(event) => setEnvSecret(event.target.checked)}
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    Secret value (hide in list views)
                  </label>
                </form>
              </Section>

              <Section
                icon={<FaKey className="h-4 w-4" />}
                title="Commission setup key"
                description="The client pastes this key into `nyx setup` and uses it as the git password. It works only for this repository."
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      selected.key.configured
                        ? 'bg-success-soft text-success'
                        : 'bg-field text-base-content/45'
                    }`}
                  >
                    {selected.key.configured
                      ? `Active · ${selected.key.hint}`
                      : 'No key yet'}
                  </span>
                  {selected.key.configured && (
                    <span className="text-[11px] text-base-content/40">
                      Created {formatWhen(selected.key.createdAt)}
                    </span>
                  )}
                </div>
                {newKey && (
                  <div className="mt-3 rounded-[18px] bg-field p-3.5">
                    <p className="text-[11px] leading-relaxed text-warning">
                      Copy this key now. It is shown once and cannot be
                      recovered later.
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <code className="min-w-0 flex-1 break-all rounded-[12px] bg-row px-3 py-2 text-[11px] text-base-content">
                        {newKey}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText(newKey, 'Commission key')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/70 hover:bg-tint-strong"
                      >
                        {copied === 'Commission key' ? (
                          <>
                            <FaCheck className="h-3 w-3 text-success" /> Copied
                          </>
                        ) : (
                          <>
                            <FaCopy className="h-3 w-3" /> Copy key
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(`nyx setup ${newKey}`, 'Setup command')
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/70 hover:bg-tint-strong"
                      >
                        <FaTerminal className="h-3 w-3" /> Copy setup command
                      </button>
                    </div>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void rotateKey()}
                    disabled={busy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content disabled:opacity-50"
                  >
                    <FaKey className="h-3 w-3" />
                    {selected.key.configured ? 'Rotate key' : 'Create key'}
                  </button>
                  {selected.key.configured && (
                    <button
                      type="button"
                      onClick={() => void revokeKey()}
                      disabled={busy}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-4 text-xs text-error/80 hover:bg-error-soft hover:text-error disabled:opacity-50"
                    >
                      <FaTrash className="h-3 w-3" /> Revoke key
                    </button>
                  )}
                </div>
              </Section>

              <Section
                icon={<FaCloud className="h-4 w-4" />}
                title="Custom domains & Cloudflare tunnel"
                description="Add the client's domain to your Cloudflare account. The client changes nameservers; when Cloudflare marks the zone active, the site creates the tunnel, DNS record and config, and running hosts switch to it automatically."
              >
                <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-base-content/50">
                  <span
                    className={`rounded-full px-2.5 py-1 font-semibold ${
                      selected.tunnel.configured
                        ? 'bg-success-soft text-success'
                        : 'bg-field text-base-content/45'
                    }`}
                  >
                    {selected.tunnel.configured
                      ? `Tunnel ready · ${selected.tunnel.hostnames.length} hostname(s)`
                      : 'No tunnel yet'}
                  </span>
                  {selected.tunnel.hostnames.length > 0 && (
                    <span>{selected.tunnel.hostnames.join(', ')}</span>
                  )}
                </div>
                {data.cloudflare.configured ? (
                  <form
                    onSubmit={connectDomain}
                    className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
                  >
                    <input
                      value={domain}
                      onChange={(event) => setDomain(event.target.value)}
                      placeholder="example.com"
                      aria-label="Domain"
                      className="h-11 min-w-0 rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                    <button
                      type="submit"
                      disabled={busy || !domain.trim()}
                      className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content disabled:opacity-50"
                    >
                      <FaExchangeAlt className="h-3 w-3" /> Connect
                    </button>
                  </form>
                ) : (
                  <p className="rounded-[16px] bg-field px-3.5 py-3 text-xs text-base-content/50">
                    Cloudflare is not connected yet. Set{' '}
                    <code>CLOUDFLARE_API_TOKEN</code> and{' '}
                    <code>CLOUDFLARE_ACCOUNT_ID</code> on the server, then
                    reload this page.
                  </p>
                )}

                {domainResult && (
                  <div
                    className={`mt-3 rounded-[18px] px-3.5 py-3 text-xs leading-relaxed ${
                      domainResult.pending
                        ? 'bg-primary-soft text-base-content/75'
                        : 'bg-success-soft text-base-content/75'
                    }`}
                  >
                    <p>{domainResult.message}</p>
                    {domainResult.pending && (
                      <div className="mt-2 rounded-[14px] bg-card px-3 py-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                          Nameservers for {domainResult.domain.domain}
                        </p>
                        <div className="mt-1.5 space-y-1">
                          {domainResult.nameservers.map((server) => (
                            <div
                              key={server}
                              className="flex items-center justify-between gap-2"
                            >
                              <code className="text-[11px] text-base-content/80">
                                {server}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(server, 'Nameserver')
                                }
                                className="inline-flex h-6 items-center gap-1 rounded-full bg-field px-2 text-[10px] text-base-content/60 hover:bg-tint-strong"
                              >
                                {copied === 'Nameserver' ? (
                                  <FaCheck className="h-2 w-2 text-success" />
                                ) : (
                                  <FaCopy className="h-2 w-2" />
                                )}
                                Copy
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void checkDomain({
                              domain: domainResult.domain.domain,
                              subdomain: domainResult.domain.subdomain,
                            })
                          }
                          className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-content disabled:opacity-50"
                        >
                          <FaSyncAlt className="h-2.5 w-2.5" /> Check
                          nameservers
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {selected.domains.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {selected.domains.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-center gap-2 rounded-[16px] bg-field px-3.5 py-2.5 text-xs"
                      >
                        <code className="min-w-0 flex-1 break-all font-medium text-base-content/80">
                          {entry.hostname}
                        </code>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            entry.status === 'active'
                              ? 'bg-success-soft text-success'
                              : 'bg-warning-soft text-warning'
                          }`}
                        >
                          {entry.status === 'active'
                            ? 'Active'
                            : 'Waiting for nameservers'}
                        </span>
                        {entry.status === 'pending-ns' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void checkDomain({
                                domain: entry.domain,
                                subdomain: entry.subdomain,
                              })
                            }
                            className="inline-flex h-7 items-center gap-1.5 rounded-full bg-row px-2.5 text-[11px] text-base-content/65 hover:bg-tint-strong disabled:opacity-50"
                          >
                            <FaSyncAlt className="h-2.5 w-2.5" /> Check
                          </button>
                        )}
                        {entry.status === 'active' && (
                          <a
                            href={`https://${entry.hostname}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] font-semibold text-primary hover:underline"
                          >
                            Open
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void removeDomain(entry.id, entry.hostname)
                          }
                          aria-label={`Disconnect ${entry.hostname}`}
                          className="grid h-7 w-7 place-items-center rounded-full text-base-content/40 hover:bg-error-soft hover:text-error disabled:opacity-50"
                        >
                          <FaTrash className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section
                icon={<FaServer className="h-4 w-4" />}
                title="Hosts & remote control"
                description="Machines running this commission with the nyx CLI. Commands are delivered on the next poll (a few seconds) and their output is saved below."
              >
                {selected.hosts.length === 0 ? (
                  <p className="rounded-[16px] bg-field px-3.5 py-3 text-xs text-base-content/45">
                    No hosts registered yet. Give the client the setup key and
                    ask them to run <code>nyx setup &lt;key&gt;</code>.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selected.hosts.map((host) => (
                      <div
                        key={host.id}
                        className="flex flex-wrap items-center gap-3 rounded-[18px] bg-field px-3.5 py-3"
                      >
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            host.online ? 'bg-success' : 'bg-base-content/25'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-base-content/85">
                            {host.name}
                            <span className="ml-2 text-[11px] font-normal text-base-content/40">
                              {host.hostname}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[11px] text-base-content/45">
                            {host.online ? 'Online' : 'Offline'} · seen{' '}
                            {formatWhen(host.lastSeen)} · app{' '}
                            {host.appStatus || '?'} · tunnel{' '}
                            {host.tunnelStatus || 'off'}
                            {host.port ? ` · port ${host.port}` : ''}
                            {host.platform ? ` · ${host.platform}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(
                            [
                              { type: 'update', label: 'Update' },
                              { type: 'restart', label: 'Restart' },
                              { type: 'start', label: 'Start' },
                              { type: 'stop', label: 'Stop' },
                              { type: 'tunnel', label: 'Tunnel' },
                              { type: 'env', label: 'Env' },
                            ] as const
                          ).map((action) => (
                            <button
                              key={action.type}
                              type="button"
                              disabled={busy || !host.online}
                              onClick={() =>
                                void queue(
                                  { hostId: host.id, type: action.type },
                                  `${action.label} queued for ${host.name}`,
                                )
                              }
                              className="inline-flex h-8 items-center rounded-full bg-row px-3 text-[11px] text-base-content/65 hover:bg-tint-strong disabled:opacity-40"
                            >
                              {action.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => void viewLogs(host.id, host.name)}
                            className="inline-flex h-8 items-center rounded-full bg-primary-soft px-3 text-[11px] font-semibold text-primary disabled:opacity-40"
                          >
                            Logs
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={sendCustomCommand}
                  className="mt-4 rounded-[20px] bg-field p-4"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                    Send a custom command
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <select
                      value={cmdType}
                      onChange={(event) =>
                        setCmdType(
                          event.target.value as
                            'run' | 'write_file' | 'read_file',
                        )
                      }
                      aria-label="Command type"
                      className="h-11 rounded-[14px] border-0 bg-row px-3 text-sm text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    >
                      <option value="run">Run shell command</option>
                      <option value="write_file">Write file on host</option>
                      <option value="read_file">Read file from host</option>
                    </select>
                    <select
                      value={cmdHost}
                      onChange={(event) => setCmdHost(event.target.value)}
                      aria-label="Target host"
                      className="h-11 rounded-[14px] border-0 bg-row px-3 text-sm text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    >
                      <option value="">All hosts</option>
                      {selected.hosts.map((host) => (
                        <option key={host.id} value={host.id}>
                          {host.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {cmdType === 'run' ? (
                    <input
                      value={cmdCommand}
                      onChange={(event) => setCmdCommand(event.target.value)}
                      placeholder="e.g. git status or ls -la"
                      aria-label="Command"
                      className="mt-2 h-11 w-full rounded-[14px] border-0 bg-row px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  ) : (
                    <input
                      value={cmdPath}
                      onChange={(event) => setCmdPath(event.target.value)}
                      placeholder="path/inside/repo"
                      aria-label="File path"
                      className="mt-2 h-11 w-full rounded-[14px] border-0 bg-row px-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  )}
                  {cmdType === 'write_file' && (
                    <textarea
                      value={cmdContent}
                      onChange={(event) => setCmdContent(event.target.value)}
                      placeholder="New file content"
                      aria-label="File content"
                      rows={4}
                      className="mt-2 w-full resize-y rounded-[14px] border-0 bg-row p-3.5 font-mono text-xs text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                    />
                  )}
                  <PrimaryButton
                    type="submit"
                    disabled={busy}
                    className="mt-2 h-10"
                  >
                    Send command
                  </PrimaryButton>
                </form>

                {selected.commands.length > 0 && (
                  <div className="mt-4 border-t border-line pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                      Recent commands
                    </p>
                    <div className="mt-2 space-y-1.5">
                      {selected.commands.map((command) => (
                        <div
                          key={command.id}
                          className="rounded-[14px] bg-field px-3 py-2 text-[11px] text-base-content/60"
                        >
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-base-content/75">
                              {command.summary}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                command.status === 'done'
                                  ? 'bg-success-soft text-success'
                                  : command.status === 'failed'
                                    ? 'bg-error-soft text-error'
                                    : 'bg-primary-soft text-primary'
                              }`}
                            >
                              {command.status}
                            </span>
                            <span>{formatWhen(command.createdAt)}</span>
                          </p>
                          {command.output && (
                            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-base-content/55">
                              {command.output}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {logHost && (
                  <div className="mt-4 rounded-[20px] bg-field p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-base-content/75">
                        {logHost.hostName} logs
                      </p>
                      <button
                        type="button"
                        onClick={() => setLogHost(null)}
                        className="inline-flex h-7 items-center rounded-full bg-row px-3 text-[11px] text-base-content/60 hover:bg-tint-strong"
                      >
                        Close
                      </button>
                    </div>
                    {logHost.logs.length === 0 ? (
                      <p className="mt-2 text-[11px] text-base-content/45">
                        No log lines uploaded yet.
                      </p>
                    ) : (
                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-[14px] bg-panel p-3 font-mono text-[10px] leading-relaxed text-base-content/70">
                        {logHost.logs
                          .map(
                            (entry) =>
                              `${entry.at.slice(11, 19)}  ${entry.line}`,
                          )
                          .join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </Section>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default CommissionsAdminPage;
