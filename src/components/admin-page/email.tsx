import { FormEvent, useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  FaAt,
  FaCheck,
  FaCopy,
  FaEnvelope,
  FaExternalLinkAlt,
  FaPlus,
  FaSyncAlt,
  FaTrash,
  FaUserPlus,
} from 'react-icons/fa';
import type {
  AdminEmailState,
  EmailAccessRole,
  EmailMailbox,
} from '../../interfaces/email';
import type { AdminPageProps } from './types';
import { PrimaryButton, Section, api, bouncy, message } from './ui';

const ROLE_LABELS: Record<EmailAccessRole, string> = {
  partner: 'Partner',
  moderator: 'Twitch moderator',
  trusted: 'Trusted',
};

const ROLE_TONE: Record<EmailAccessRole, string> = {
  partner: 'bg-primary-soft text-primary',
  moderator: 'bg-warning-soft text-warning',
  trusted: 'bg-success-soft text-success',
};

const initial = (value: string): string =>
  value.trim().charAt(0).toUpperCase() || '?';

const EmailAdminPage = ({ onExpired, notify }: AdminPageProps) => {
  const [data, setData] = useState<AdminEmailState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [local, setLocal] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [discordId, setDiscordId] = useState('');
  const [label, setLabel] = useState('');
  const [role, setRole] = useState<EmailAccessRole>('trusted');
  const [accessMailbox, setAccessMailbox] = useState('');
  const [copied, setCopied] = useState(false);

  const [previewHtml, setPreviewHtml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const state = await api<AdminEmailState>('/api/admin/email');
      setData(state);
      setAccessMailbox(
        (current) => current || state.mailboxes[0]?.address || 'all',
      );
      setError(null);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [onExpired]);

  const loadPreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const result = await api<{ html: string }>('/api/admin/email/preview');
      setPreviewHtml(result.html);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setPreviewLoading(false);
    }
  }, [onExpired]);

  useEffect(() => {
    void load();
    void loadPreview();
  }, [load, loadPreview]);

  useEffect(() => {
    if (error) notify('error', error);
  }, [error, notify]);

  const addMailbox = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ mailbox: EmailMailbox }>(
        '/api/admin/email/mailboxes',
        {
          method: 'POST',
          body: JSON.stringify({
            local: local.trim(),
            name: displayName.trim(),
          }),
        },
      );
      setLocal('');
      setDisplayName('');
      await load();
      notify('success', `${result.mailbox.address} added`);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const removeMailbox = async (mailbox: EmailMailbox) => {
    if (
      !window.confirm(
        `Remove ${mailbox.address}? Its messages stay in Resend, but the address disappears from the mail page.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(
        `/api/admin/email/mailboxes/${encodeURIComponent(mailbox.id)}`,
        {
          method: 'DELETE',
        },
      );
      await load();
      notify('success', `${mailbox.address} removed`);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const addAccess = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/admin/email/access', {
        method: 'POST',
        body: JSON.stringify({
          discordId: discordId.trim(),
          label: label.trim(),
          role,
          mailbox: accessMailbox === 'all' ? '' : accessMailbox,
        }),
      });
      setDiscordId('');
      setLabel('');
      setRole('trusted');
      setAccessMailbox(data?.mailboxes[0]?.address || 'all');
      await load();
      notify('success', 'Mail access added');
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const updateAccessMailbox = async (
    id: string,
    name: string,
    mailbox: string,
  ) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/email/access/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ mailbox: mailbox === 'all' ? '' : mailbox }),
      });
      await load();
      notify(
        'success',
        mailbox === 'all'
          ? `${name || 'That person'} can use all mailboxes`
          : `${name || 'That person'} is limited to ${mailbox}`,
      );
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const removeAccess = async (id: string, name: string) => {
    if (!window.confirm(`Remove ${name || 'this person'} from email access?`)) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/email/access/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await load();
      notify('success', 'Access removed');
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const copyWebhook = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.webhookUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy the webhook URL.');
    }
  };

  if (loading && !data) {
    return (
      <div className="h-48 w-full animate-pulse rounded-[28px] bg-tint-strong" />
    );
  }
  if (!data) return null;

  const connected = data.configured.resend && data.configured.webhook;

  return (
    <div className="space-y-5">
      <Section
        icon={<FaEnvelope className="h-4 w-4" />}
        title="Resend connection"
        description="Send and receive branded mail on your domain through Resend."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Sending API key
            </p>
            <p className="mt-2 flex items-center gap-2 text-sm font-medium text-base-content">
              <span
                className={`h-2 w-2 rounded-full ${
                  data.configured.resend ? 'bg-success' : 'bg-warning'
                }`}
              />
              {data.configured.resend ? 'Connected' : 'Not configured'}
            </p>
            <p className="mt-1 text-xs text-base-content/45">RESEND_API_KEY</p>
          </div>
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Incoming webhook
            </p>
            <p className="mt-2 flex items-center gap-2 text-sm font-medium text-base-content">
              <span
                className={`h-2 w-2 rounded-full ${
                  data.configured.webhook ? 'bg-success' : 'bg-warning'
                }`}
              />
              {data.configured.webhook ? 'Ready' : 'Not configured'}
            </p>
            <p className="mt-1 text-xs text-base-content/45">
              RESEND_WEBHOOK_SECRET
            </p>
          </div>
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Mail domain
            </p>
            <p className="mt-2 truncate text-sm font-medium text-base-content">
              @{data.domain}
            </p>
            <p className="mt-1 text-xs text-base-content/45">EMAIL_DOMAIN</p>
          </div>
        </div>

        <div className="mt-4 grid gap-2.5">
          <div className="flex flex-wrap items-center gap-2 rounded-[20px] bg-row px-4 py-3">
            <span className="text-xs text-base-content/50">Mail page</span>
            <a
              href={data.mailUrl}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              {data.mailUrl}
              <FaExternalLinkAlt className="h-3 w-3" />
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-2 rounded-[20px] bg-row px-4 py-3">
            <span className="text-xs text-base-content/50">
              Webhook endpoint
            </span>
            <code className="min-w-0 flex-1 truncate px-2 text-right text-xs text-base-content/70">
              {data.webhookUrl}
            </code>
            <button
              type="button"
              onClick={() => void copyWebhook()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content"
            >
              {copied ? (
                <>
                  <FaCheck className="h-3 w-3 text-success" /> Copied
                </>
              ) : (
                <>
                  <FaCopy className="h-3 w-3" /> Copy
                </>
              )}
            </button>
          </div>
        </div>

        {!connected && (
          <div className="mt-4 rounded-[20px] bg-warning-soft px-4 py-3 text-xs leading-relaxed text-warning">
            {!data.configured.resend && (
              <p>
                Add <code>RESEND_API_KEY</code> to the server <code>.env</code>{' '}
                so the mail page can send and read messages.
              </p>
            )}
            {!data.configured.webhook && (
              <p className={data.configured.resend ? '' : 'mt-1'}>
                Add <code>RESEND_WEBHOOK_SECRET</code> and create a Resend
                webhook for <code>email.received</code> pointing at the URL
                above. Then verify the domain and its MX record in Resend.
              </p>
            )}
          </div>
        )}
      </Section>

      <Section
        icon={<FaAt className="h-4 w-4" />}
        title="Mailboxes"
        description={`Addresses on @${data.domain}. Switch between them in the mail page.`}
      >
        <div className="grid gap-2.5">
          {data.mailboxes.map((mailbox) => (
            <motion.div
              key={mailbox.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={bouncy}
              className="flex items-center gap-3 rounded-[20px] bg-row p-3.5"
            >
              <span
                aria-hidden="true"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] text-sm font-bold text-white"
                style={{ backgroundColor: mailbox.color }}
              >
                {initial(mailbox.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-base-content">
                  {mailbox.name}
                </p>
                <p className="truncate text-xs text-base-content/50">
                  {mailbox.address}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void removeMailbox(mailbox)}
                disabled={busy || data.mailboxes.length <= 1}
                aria-label={`Remove ${mailbox.address}`}
                title={
                  data.mailboxes.length <= 1
                    ? 'Keep at least one mailbox'
                    : `Remove ${mailbox.address}`
                }
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-error/75 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-30"
              >
                <FaTrash className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          ))}
        </div>

        <form
          onSubmit={addMailbox}
          className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        >
          <label className="block">
            <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Address
            </span>
            <div className="flex h-11 items-center rounded-[14px] bg-field px-3.5 transition-colors focus-within:ring-2 focus-within:ring-primary">
              <input
                className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-base-content placeholder:text-base-content/30 focus:outline-none"
                value={local}
                onChange={(event) => setLocal(event.target.value)}
                placeholder="billing"
                maxLength={40}
                required
                aria-label="Mailbox address"
              />
              <span className="shrink-0 text-sm text-base-content/35">
                @{data.domain}
              </span>
            </div>
          </label>
          <label className="block">
            <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Display name
            </span>
            <input
              className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Nyxen Billing"
              maxLength={60}
            />
          </label>
          <PrimaryButton
            type="submit"
            disabled={busy || !local.trim()}
            className="h-11 w-full sm:w-auto"
          >
            <FaPlus className="h-3 w-3" />
            Add mailbox
          </PrimaryButton>
        </form>
      </Section>

      <Section
        icon={<FaUserPlus className="h-4 w-4" />}
        title="Trusted access"
        description="Only the owner and people listed here can open the mail page. Everyone signs in with Discord."
      >
        <div className="mb-4 rounded-[20px] bg-primary-soft px-4 py-3 text-xs leading-relaxed text-primary">
          The owner always sees every mailbox. Pick one mailbox to limit a
          person to that address only, such as a Twitch moderator who should see
          just one inbox. Change it at any time in the person&apos;s row. An
          amber &ldquo;All mailboxes&rdquo; badge means they can open every
          address. Removing someone ends their access at once.
        </div>

        <div className="grid gap-2.5">
          {data.access.length === 0 ? (
            <p className="rounded-[20px] bg-field px-4 py-6 text-center text-xs text-base-content/40">
              No one else is allowlisted yet. Only the owner can sign in.
            </p>
          ) : (
            data.access.map((entry) => (
              <motion.div
                key={entry.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={bouncy}
                className="flex flex-wrap items-center gap-3 rounded-[20px] bg-row p-3.5"
              >
                <span
                  aria-hidden="true"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"
                >
                  <FaUserPlus className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium text-base-content">
                      {entry.label || 'Trusted person'}
                    </p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ROLE_TONE[entry.role]
                      }`}
                    >
                      {ROLE_LABELS[entry.role]}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        entry.mailbox
                          ? 'bg-primary-soft text-primary'
                          : 'bg-warning-soft text-warning'
                      }`}
                    >
                      {entry.mailbox || 'All mailboxes'}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-base-content/45">
                    Discord ID {entry.discordId}
                  </p>
                </div>
                <label className="shrink-0">
                  <span className="sr-only">
                    Mailbox access for {entry.label || entry.discordId}
                  </span>
                  <select
                    value={entry.mailbox || 'all'}
                    onChange={(event) =>
                      void updateAccessMailbox(
                        entry.id,
                        entry.label || entry.discordId,
                        event.target.value,
                      )
                    }
                    disabled={busy}
                    aria-label={`Mailbox access for ${
                      entry.label || entry.discordId
                    }`}
                    title="Change mailbox access"
                    className={`h-9 appearance-none rounded-full border-0 px-3 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 ${
                      entry.mailbox
                        ? 'bg-field text-base-content'
                        : 'bg-warning-soft text-warning'
                    }`}
                  >
                    {data.mailboxes.map((mailbox) => (
                      <option key={mailbox.id} value={mailbox.address}>
                        {mailbox.address}
                      </option>
                    ))}
                    <option value="all">All mailboxes</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    void removeAccess(entry.id, entry.label || entry.discordId)
                  }
                  disabled={busy}
                  aria-label={`Remove ${entry.label || entry.discordId}`}
                  title={`Remove ${entry.label || entry.discordId}`}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-error/75 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-40"
                >
                  <FaTrash className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            ))
          )}
        </div>

        <form
          onSubmit={addAccess}
          className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_0.85fr_0.95fr_auto] lg:items-end"
        >
          <label className="block">
            <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Discord ID
            </span>
            <input
              className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              value={discordId}
              onChange={(event) => setDiscordId(event.target.value)}
              placeholder="123456789012345678"
              inputMode="numeric"
              required
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Name
            </span>
            <input
              className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Alex"
              maxLength={60}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Role
            </span>
            <select
              className="h-11 w-full appearance-none rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              value={role}
              onChange={(event) =>
                setRole(event.target.value as EmailAccessRole)
              }
            >
              <option value="partner">Partner</option>
              <option value="moderator">Twitch moderator</option>
              <option value="trusted">Trusted</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Mailbox access
            </span>
            <select
              className="h-11 w-full appearance-none rounded-[14px] border-0 bg-field px-3.5 text-[15px] text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              value={accessMailbox === '' ? 'all' : accessMailbox}
              onChange={(event) => setAccessMailbox(event.target.value)}
            >
              {data.mailboxes.map((mailbox) => (
                <option key={mailbox.id} value={mailbox.address}>
                  {mailbox.address}
                </option>
              ))}
              <option value="all">All mailboxes</option>
            </select>
          </label>
          <PrimaryButton
            type="submit"
            disabled={busy || !discordId.trim()}
            className="h-11 w-full lg:w-auto"
          >
            <FaPlus className="h-3 w-3" />
            Allow
          </PrimaryButton>
        </form>
        <p className="mt-2 px-1 text-[11px] leading-relaxed text-base-content/35">
          To find a Discord ID: turn on Developer Mode in Discord settings, then
          right-click the person and choose Copy User ID.
        </p>
      </Section>

      <Section
        icon={<FaEnvelope className="h-4 w-4" />}
        title="Branded receipt preview"
        description="The email a payer gets from a paid invoice, styled with the site's palette."
      >
        <div className="overflow-hidden rounded-[24px] border border-line bg-white">
          {previewLoading && !previewHtml ? (
            <div className="flex h-[900px] items-center justify-center text-xs text-base-content/40">
              <FaSyncAlt className="mr-2 h-3 w-3 animate-spin" />
              Rendering preview…
            </div>
          ) : (
            <iframe
              title="Branded receipt email preview"
              sandbox=""
              srcDoc={previewHtml}
              className="h-[900px] w-full bg-white"
            />
          )}
        </div>
      </Section>
    </div>
  );
};

export default EmailAdminPage;
