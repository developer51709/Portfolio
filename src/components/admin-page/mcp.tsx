import { useCallback, useEffect, useState } from 'react';
import {
  FaCheck,
  FaCopy,
  FaPlug,
  FaRobot,
  FaShieldAlt,
  FaSyncAlt,
  FaTrash,
} from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { Section, api, message } from './ui';

interface McpAdminState {
  token: { configured: boolean; hint: string; createdAt: string };
  origin: string;
  endpoint: string;
  transport: string;
  tools: Array<{ name: string; description: string }>;
  docs: Array<{ slug: string; title: string; description: string }>;
  cloudflare: { configured: boolean };
  github: { configured: boolean };
}

const McpAdminPage = ({ onExpired, notify }: AdminPageProps) => {
  const [data, setData] = useState<McpAdminState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const state = await api<McpAdminState>('/api/admin/mcp');
      setData(state);
      setError(null);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [onExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (error) notify('error', error);
  }, [error, notify]);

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

  const rotate = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ token: string }>('/api/admin/mcp/token', {
        method: 'POST',
      });
      setNewToken(result.token);
      await load();
      notify('success', 'New MCP bearer token created');
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (
      !window.confirm(
        'Revoke the MCP token? Connected AI agents will get 401 until you create a new token.',
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/api/admin/mcp/token', { method: 'DELETE' });
      setNewToken(null);
      await load();
      notify('success', 'MCP token revoked');
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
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
        icon={<FaPlug className="h-4 w-4" />}
        title="MCP connection"
        description="Connect an AI agent to this custom MCP server in the Freebuff integrations page. The bearer token is managed here and is shown once when created."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Endpoint URL
            </p>
            <code className="mt-2 block break-all text-xs text-base-content/80">
              {data.endpoint}
            </code>
            <button
              type="button"
              onClick={() => void copyText(data.endpoint, 'Endpoint URL')}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/65 hover:bg-tint-strong"
            >
              {copied === 'Endpoint URL' ? (
                <>
                  <FaCheck className="h-3 w-3 text-success" /> Copied
                </>
              ) : (
                <>
                  <FaCopy className="h-3 w-3" /> Copy URL
                </>
              )}
            </button>
            <p className="mt-2 text-[11px] leading-relaxed text-base-content/45">
              {data.transport}. Use <code>/mcp</code> on the mcp subdomain or on
              this site; both accept the token.
            </p>
          </div>

          <div className="rounded-[20px] bg-field p-4">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              <FaShieldAlt className="h-3 w-3" /> Bearer token
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-medium text-base-content">
              <span
                className={`h-2 w-2 rounded-full ${
                  data.token.configured ? 'bg-success' : 'bg-warning'
                }`}
              />
              {data.token.configured
                ? `Active · ${data.token.hint}`
                : 'No token yet'}
            </p>
            {data.token.configured && (
              <p className="mt-1 text-[11px] text-base-content/45">
                Created {new Date(data.token.createdAt).toLocaleString()}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void rotate()}
                disabled={busy}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content disabled:opacity-50"
              >
                <FaSyncAlt className="h-3 w-3" />
                {data.token.configured ? 'Rotate token' : 'Create token'}
              </button>
              {data.token.configured && (
                <button
                  type="button"
                  onClick={() => void revoke()}
                  disabled={busy}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-row px-4 text-xs text-error/80 hover:bg-error-soft hover:text-error disabled:opacity-50"
                >
                  <FaTrash className="h-3 w-3" /> Revoke
                </button>
              )}
            </div>
          </div>
        </div>

        {newToken && (
          <div className="mt-3 rounded-[18px] bg-field p-3.5">
            <p className="text-[11px] leading-relaxed text-warning">
              Copy this bearer token now. It is shown once and cannot be
              recovered later. Paste it in Freebuff → Integrations → MCP server
              → Authentication → Bearer token.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-[12px] bg-row px-3 py-2 text-[11px] text-base-content">
                {newToken}
              </code>
              <button
                type="button"
                onClick={() => void copyText(newToken, 'MCP token')}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/70 hover:bg-tint-strong"
              >
                {copied === 'MCP token' ? (
                  <>
                    <FaCheck className="h-3 w-3 text-success" /> Copied
                  </>
                ) : (
                  <>
                    <FaCopy className="h-3 w-3" /> Copy token
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 rounded-[20px] bg-field p-4 text-xs leading-relaxed text-base-content/55">
          <p className="font-semibold text-base-content/75">How to connect</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4">
            <li>Create the token above and copy it.</li>
            <li>Open Freebuff → Integrations and add a custom MCP server.</li>
            <li>
              URL: <code>{data.endpoint}</code>
            </li>
            <li>
              Authentication: bearer token{' '}
              <code>
                {newToken
                  ? '…'
                  : data.token.configured
                    ? data.token.hint
                    : '(create one)'}
              </code>
            </li>
            <li>
              The agent starts by reading <code>docs_list</code> /{' '}
              <code>docs_read</code>, then manages repos, hosts and invoices.
            </li>
          </ol>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
            <span
              className={`rounded-full px-2.5 py-1 font-semibold ${
                data.github.configured
                  ? 'bg-success-soft text-success'
                  : 'bg-warning-soft text-warning'
              }`}
            >
              GitHub token {data.github.configured ? 'configured' : 'missing'}
            </span>
            <span
              className={`rounded-full px-2.5 py-1 font-semibold ${
                data.cloudflare.configured
                  ? 'bg-success-soft text-success'
                  : 'bg-warning-soft text-warning'
              }`}
            >
              Cloudflare {data.cloudflare.configured ? 'configured' : 'missing'}
            </span>
          </div>
        </div>
      </Section>

      <Section
        icon={<FaRobot className="h-4 w-4" />}
        title={`Available tools (${data.tools.length})`}
        description="Every tool an agent can call: docs, commission repos and files, env vars, keys, hosts, logs, domains, tunnels and invoices."
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {data.tools.map((tool) => (
            <div
              key={tool.name}
              className="rounded-[16px] bg-field px-3.5 py-2.5"
            >
              <code className="text-[11px] font-semibold text-base-content/80">
                {tool.name}
              </code>
              <p className="mt-0.5 text-[11px] leading-relaxed text-base-content/50">
                {tool.description}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
            Documentation guides
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {data.docs.map((doc) => (
              <span
                key={doc.slug}
                title={doc.description}
                className="rounded-full bg-field px-3 py-1.5 text-[11px] text-base-content/60"
              >
                <code>{doc.slug}</code> · {doc.title}
              </span>
            ))}
          </div>
        </div>
      </Section>
    </div>
  );
};

export default McpAdminPage;
