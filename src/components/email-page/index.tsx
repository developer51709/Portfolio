import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  FaArrowLeft,
  FaDiscord,
  FaEnvelope,
  FaInbox,
  FaPaperclip,
  FaPaperPlane,
  FaPen,
  FaReply,
  FaSearch,
  FaSignOutAlt,
  FaSyncAlt,
} from 'react-icons/fa';
import type {
  EmailDetail,
  EmailFolder,
  EmailListResponse,
  EmailMailbox,
  EmailSessionResponse,
  EmailSummary,
} from '../../interfaces/email';
import { ApiError, PrimaryButton, api, message } from '../admin-page/ui';
import SiteBackground from '../site-background';
import Compose, { type ComposeDraft } from './compose';

const brandName = (): string => {
  const title = CONFIG.seo?.title ?? '';
  return title.split(/\s+[—|-]\s+/)[0]?.trim() || 'Mail';
};

const parseAddress = (value: string): { name: string; address: string } => {
  const trimmed = value.trim();
  const match = /^(.*)<([^>]+)>\s*$/.exec(trimmed);
  if (match) {
    const name = (match[1] ?? '').trim().replace(/^"|"$/g, '').trim();
    const address = (match[2] ?? '').trim();
    return { name: name || address, address };
  }
  return { name: trimmed, address: trimmed };
};

const AVATAR_COLORS = [
  '#4f7cff',
  '#22c55e',
  '#f59e0b',
  '#a78bfa',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#14b8a6',
];

const colorFor = (value: string): string => {
  let sum = 0;
  for (let index = 0; index < value.length; index += 1) {
    sum += value.charCodeAt(index);
  }
  return AVATAR_COLORS[sum % AVATAR_COLORS.length] ?? '#4f7cff';
};

const initials = (value: string): string => {
  const words = value
    .trim()
    .split(/[\s.@_-]+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0]?.charAt(0) ?? '';
  const second = words.length > 1 ? (words[1]?.charAt(0) ?? '') : '';
  return `${first}${second}`.toUpperCase() || '?';
};

const timeLabel = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

const fullDate = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const formatSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const FOLDERS: Array<{ value: EmailFolder; label: string }> = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'sent', label: 'Sent' },
  { value: 'all', label: 'All' },
];

const MailboxAvatar = ({
  mailbox,
  className = 'h-9 w-9 rounded-[13px] text-xs',
}: {
  mailbox: EmailMailbox;
  className?: string;
}) => (
  <span
    aria-hidden="true"
    style={{ backgroundColor: mailbox.color }}
    className={`grid shrink-0 place-items-center font-bold text-white ${className}`}
  >
    {initials(mailbox.name)}
  </span>
);

const EmailPage = () => {
  const brand = brandName();
  const [session, setSession] = useState<EmailSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [mailboxAddress, setMailboxAddress] = useState('');
  const [folder, setFolder] = useState<EmailFolder>('inbox');
  const [messages, setMessages] = useState<EmailSummary[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [unread, setUnread] = useState<Record<string, number>>({});

  const [selected, setSelected] = useState<EmailSummary | null>(null);
  const [detail, setDetail] = useState<EmailDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [compose, setCompose] = useState<ComposeDraft | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const handleAuthError = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      setSession((current) =>
        current
          ? { ...current, authenticated: false, user: null, mailboxes: [] }
          : current,
      );
      setMessages([]);
      setSelected(null);
      setDetail(null);
      return true;
    }
    return false;
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const data = await api<EmailSessionResponse>('/api/email/session');
      setSession(data);
      if (data.authenticated && data.mailboxes.length > 0) {
        setMailboxAddress(
          (current) => current || data.mailboxes[0]?.address || '',
        );
      }
      setError(null);
    } catch (err) {
      setError(message(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
    const params = new URLSearchParams(window.location.search);
    const code = params.get('error');
    if (code) {
      setLoginError(
        code === 'not-allowed'
          ? 'That Discord account is not on the email allowlist yet. Ask the owner to add your Discord ID.'
          : 'Discord sign-in did not finish. Please try again.',
      );
      params.delete('error');
      const rest = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${rest ? `?${rest}` : ''}`,
      );
    }
  }, [loadSession]);

  const loadMessages = useCallback(
    async (address: string, wantedFolder: EmailFolder) => {
      if (!address) {
        setMessages([]);
        return;
      }
      setListLoading(true);
      try {
        const data = await api<EmailListResponse>(
          `/api/email/messages?mailbox=${encodeURIComponent(
            address,
          )}&folder=${wantedFolder}`,
        );
        setMessages(data.messages);
        setWarning(data.warning ?? null);
        setError(null);
      } catch (err) {
        if (!handleAuthError(err)) setError(message(err));
      } finally {
        setListLoading(false);
      }
    },
    [handleAuthError],
  );

  const loadUnread = useCallback(async () => {
    try {
      const data = await api<{ counts: Record<string, number> }>(
        '/api/email/unread',
      );
      setUnread(data.counts);
    } catch (err) {
      handleAuthError(err);
    }
  }, [handleAuthError]);

  useEffect(() => {
    if (!session?.authenticated || !mailboxAddress) return;
    void loadMessages(mailboxAddress, folder);
  }, [session?.authenticated, mailboxAddress, folder, loadMessages]);

  useEffect(() => {
    if (!session?.authenticated) return;
    void loadUnread();
  }, [session?.authenticated, loadUnread]);

  const currentMailbox =
    session?.mailboxes.find((mailbox) => mailbox.address === mailboxAddress) ??
    session?.mailboxes[0];

  const selectMailbox = (address: string) => {
    setMailboxAddress(address);
    setFolder('inbox');
    setSelected(null);
    setDetail(null);
  };

  const selectFolder = (next: EmailFolder) => {
    setFolder(next);
    setSelected(null);
    setDetail(null);
  };

  const refresh = () => {
    if (!mailboxAddress) return;
    void loadMessages(mailboxAddress, folder);
    void loadUnread();
  };

  const openMessage = async (summary: EmailSummary) => {
    setSelected(summary);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await api<{ message: EmailDetail }>(
        `/api/email/messages/${encodeURIComponent(
          summary.id,
        )}?direction=${summary.direction}`,
      );
      setDetail(data.message);
      if (summary.direction === 'inbound' && !summary.read) {
        setMessages((current) =>
          current.map((entry) =>
            entry.id === summary.id && entry.direction === summary.direction
              ? { ...entry, read: true }
              : entry,
          ),
        );
        setSelected((current) =>
          current && current.id === summary.id
            ? { ...current, read: true }
            : current,
        );
        await api(
          `/api/email/messages/${encodeURIComponent(summary.id)}/read`,
          {
            method: 'POST',
            body: JSON.stringify({ direction: summary.direction }),
          },
        ).catch(() => undefined);
        void loadUnread();
      }
    } catch (err) {
      if (!handleAuthError(err)) setError(message(err));
      setSelected(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const openCompose = () => {
    setCompose({
      mailbox: currentMailbox?.address ?? session?.mailboxes[0]?.address ?? '',
      to: '',
      cc: '',
      subject: '',
      body: '',
      branded: true,
    });
  };

  const reply = () => {
    if (!detail) return;
    const target =
      detail.direction === 'inbound'
        ? parseAddress(detail.from).address
        : (detail.to[0] ?? '');
    const subject = /^re:/i.test(detail.subject)
      ? detail.subject
      : `Re: ${detail.subject}`;
    setCompose({
      mailbox: currentMailbox?.address ?? detail.mailbox,
      to: target,
      cc: '',
      subject,
      body: '',
      branded: true,
      inReplyTo: detail.messageId ?? undefined,
    });
  };

  const handleSent = (address: string) => {
    showToast('Message sent');
    if (address !== mailboxAddress) {
      setMailboxAddress(address);
    }
    setFolder('sent');
    setSelected(null);
    setDetail(null);
    void loadUnread();
  };

  const signOut = async () => {
    try {
      await api('/api/email/logout', { method: 'POST' });
    } catch {
      // The session may already be gone; clearing the page still works.
    }
    setSession((current) =>
      current
        ? { ...current, authenticated: false, user: null, mailboxes: [] }
        : current,
    );
    setMessages([]);
    setSelected(null);
    setDetail(null);
  };

  if (loading) {
    return (
      <div className="relative min-h-dvh text-base-content">
        <SiteBackground />
        <div className="relative z-10 mx-auto max-w-6xl px-4 pb-8 pt-6 sm:px-6 lg:px-10 lg:pt-10">
          <div className="mb-8 space-y-3">
            <div className="h-3 w-24 animate-pulse rounded-full bg-tint-strong" />
            <div className="h-8 w-52 animate-pulse rounded-full bg-tint-strong" />
            <div className="h-3 w-72 max-w-full animate-pulse rounded-full bg-tint-strong" />
          </div>
          <div className="grid gap-4 lg:grid-cols-[220px_330px_minmax(0,1fr)] xl:grid-cols-[230px_360px_minmax(0,1fr)]">
            <div className="hidden h-80 animate-pulse rounded-[28px] bg-tint-strong lg:block" />
            <div className="h-96 animate-pulse rounded-[28px] bg-tint-strong" />
            <div className="hidden h-96 animate-pulse rounded-[28px] bg-tint-strong md:block" />
          </div>
        </div>
      </div>
    );
  }

  if (!session?.authenticated) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4 py-10">
        <SiteBackground />
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative z-10 w-full max-w-md rounded-[28px] bg-card p-6 text-center shadow-2xl sm:p-8"
        >
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-[20px] bg-primary text-xl font-bold text-primary-content">
            {brand.charAt(0).toUpperCase() || 'M'}
          </div>
          <p className="mb-2 inline-flex rounded-full bg-primary-soft px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
            Private mail
          </p>
          <h1 className="text-2xl font-bold text-base-content">
            Sign in to {brand} Mail
          </h1>
          <p className="mb-6 mt-2 text-sm leading-relaxed text-base-content/55">
            Use Discord to open your mailboxes. Only the owner and people on the
            trusted-access list can sign in.
          </p>

          {loginError && (
            <p
              role="alert"
              className="mb-4 rounded-[20px] bg-error-soft px-4 py-3 text-left text-sm leading-relaxed text-error"
            >
              {loginError}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="mb-4 rounded-[20px] bg-error-soft px-4 py-3 text-left text-sm leading-relaxed text-error"
            >
              {error}
            </p>
          )}

          {session && !session.configured.discord ? (
            <div className="rounded-[20px] bg-field p-4 text-left text-xs leading-relaxed text-base-content/60">
              Discord sign-in is not configured yet. Add{' '}
              <code>DISCORD_CLIENT_ID</code>, <code>DISCORD_CLIENT_SECRET</code>{' '}
              and <code>ADMIN_DISCORD_ID</code> to the server <code>.env</code>,
              plus the redirect URI <code>/api/email/callback</code> on the
              Discord application, then restart the service.
            </div>
          ) : (
            <PrimaryButton
              className="w-full"
              onClick={() => {
                window.location.href = '/api/email/login';
              }}
            >
              <FaDiscord className="h-4 w-4" /> Sign in with Discord
            </PrimaryButton>
          )}

          <p className="mt-5 text-[11px] text-base-content/35">
            Mail page · {session?.domain ?? 'nyxen.dev'}
          </p>
        </motion.div>
      </div>
    );
  }

  const mailboxes = session.mailboxes;
  const needle = query.trim().toLowerCase();
  const visible = messages.filter((entry) => {
    if (!needle) return true;
    return [entry.from, entry.subject, entry.preview, ...entry.to]
      .join(' ')
      .toLowerCase()
      .includes(needle);
  });
  const sender = detail ? parseAddress(detail.from) : null;
  const accessLabel =
    session.user?.role === 'owner'
      ? 'the owner'
      : session.user?.label || 'a trusted member';

  if (mailboxes.length === 0) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4 py-10">
        <SiteBackground />
        <div className="relative z-10 w-full max-w-md rounded-[28px] bg-card p-6 text-center shadow-2xl sm:p-8">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-[20px] bg-primary-soft text-primary">
            <FaEnvelope className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold text-base-content">
            No mailboxes yet
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-base-content/55">
            Add an address on @{session.domain} in the admin console&apos;s
            Email page, then come back here.
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="btn btn-outline btn-sm mt-5 h-10 gap-2 rounded-full px-4"
          >
            <FaSignOutAlt className="h-3 w-3" /> Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-dvh text-base-content">
      <SiteBackground />
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-24 pt-6 sm:px-6 lg:px-10 lg:pb-8 lg:pt-10">
        <header className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="mb-2 text-xs uppercase tracking-[0.2em] text-base-content/40">
              Private mail
            </p>
            <h1 className="flex items-center gap-3 text-2xl font-bold text-base-content sm:text-3xl">
              <span
                aria-hidden="true"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary"
              >
                <FaEnvelope className="h-4 w-4 sm:h-5 sm:w-5" />
              </span>
              <span className="truncate">{brand} Mail</span>
            </h1>
            <p className="mt-2 max-w-xl text-sm text-base-content/50">
              Mail from @{session.domain}. Switch mailboxes, reply and send
              branded email.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex min-w-0 items-center gap-2 rounded-full bg-card py-1 pl-1 pr-3 text-xs">
              {session.user?.avatar ? (
                <img
                  src={session.user.avatar}
                  alt=""
                  className="h-8 w-8 rounded-full object-cover"
                />
              ) : (
                <span className="grid h-8 w-8 place-items-center rounded-full bg-primary-soft text-[10px] font-bold text-primary">
                  {initials(session.user?.username ?? '')}
                </span>
              )}
              <span className="max-w-[7.5rem] truncate text-base-content/75">
                {session.user?.username}
              </span>
              <span className="hidden rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary sm:inline">
                {session.user?.role === 'owner' ? 'Owner' : session.user?.label}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="Sign out"
              title="Sign out"
              className="btn btn-outline btn-sm h-10 w-10 gap-2 rounded-full p-0 sm:w-auto sm:px-4"
            >
              <FaSignOutAlt className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>

        {/* Phone and tablet mailbox switcher, in place of the desktop sidebar. */}
        <div className="mb-4 rounded-[24px] bg-card p-2.5 lg:hidden">
          <div
            className="flex items-center gap-1.5 overflow-x-auto px-0.5 pb-0.5"
            role="group"
            aria-label="Mailboxes"
          >
            {mailboxes.map((mailbox) => {
              const active = mailbox.address === currentMailbox?.address;
              const count = unread[mailbox.address.toLowerCase()] ?? 0;
              return (
                <button
                  key={mailbox.id}
                  type="button"
                  onClick={() => selectMailbox(mailbox.address)}
                  aria-pressed={active}
                  title={mailbox.address}
                  className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-full pl-1.5 pr-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-primary text-primary-content'
                      : 'bg-field text-base-content/65 hover:bg-tint-strong hover:text-base-content'
                  }`}
                >
                  <MailboxAvatar
                    mailbox={mailbox}
                    className="h-7 w-7 rounded-full text-[10px]"
                  />
                  <span className="max-w-[9rem] truncate">{mailbox.name}</span>
                  {count > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                        active
                          ? 'bg-primary-content text-primary'
                          : 'bg-primary text-primary-content'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid items-start gap-4 md:grid-cols-[340px_minmax(0,1fr)] lg:min-h-[calc(100dvh-200px)] lg:grid-cols-[220px_330px_minmax(0,1fr)] lg:items-stretch xl:grid-cols-[230px_360px_minmax(0,1fr)]">
          <aside className="hidden lg:flex lg:flex-col lg:rounded-[28px] lg:bg-card lg:p-4">
            <PrimaryButton
              type="button"
              onClick={openCompose}
              className="mb-4 w-full"
            >
              <FaPen className="h-3.5 w-3.5" /> Compose
            </PrimaryButton>
            <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-base-content/40">
              Mailboxes
            </p>
            <div className="space-y-1">
              {mailboxes.map((mailbox) => {
                const active = mailbox.address === currentMailbox?.address;
                const count = unread[mailbox.address.toLowerCase()] ?? 0;
                return (
                  <button
                    key={mailbox.id}
                    type="button"
                    onClick={() => selectMailbox(mailbox.address)}
                    aria-current={active ? 'true' : undefined}
                    className={`flex w-full items-center gap-2.5 rounded-[18px] px-2.5 py-2.5 text-left transition-colors ${
                      active ? 'bg-primary-soft' : 'hover:bg-tint'
                    }`}
                  >
                    <MailboxAvatar mailbox={mailbox} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-base-content">
                        {mailbox.name}
                      </span>
                      <span className="block truncate text-[11px] text-base-content/45">
                        {mailbox.address}
                      </span>
                    </span>
                    {count > 0 && (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-content">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-auto border-t border-line px-2 pb-1 pt-4 text-[11px] leading-relaxed text-base-content/40">
              Signed in as{' '}
              <span className="text-base-content/65">{accessLabel}</span>
            </div>
          </aside>

          <section
            className={`flex min-w-0 flex-col rounded-[28px] bg-card ${
              selected ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="border-b border-line px-4 pb-4 pt-4 sm:px-5 sm:pt-5">
              <div className="flex items-center gap-2.5">
                <MailboxAvatar
                  mailbox={currentMailbox ?? mailboxes[0]!}
                  className="h-10 w-10 rounded-[14px] text-xs"
                />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-semibold leading-tight text-base-content">
                    {currentMailbox?.name}
                  </h2>
                  <p className="truncate text-xs text-base-content/45">
                    {currentMailbox?.address}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={refresh}
                  disabled={listLoading}
                  aria-label="Refresh mail"
                  title="Refresh mail"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-field text-base-content/60 transition-colors hover:bg-tint-strong hover:text-base-content"
                >
                  <FaSyncAlt
                    className={`h-3.5 w-3.5 ${
                      listLoading ? 'animate-spin' : ''
                    }`}
                  />
                </button>
              </div>
              <div className="mt-3 flex items-center gap-1 rounded-full bg-field p-1">
                {FOLDERS.map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    onClick={() => selectFolder(entry.value)}
                    aria-pressed={folder === entry.value}
                    className={`h-9 flex-1 rounded-full px-3 text-xs font-semibold transition-colors ${
                      folder === entry.value
                        ? 'bg-primary text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              <label className="relative mt-3 block">
                <FaSearch className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-base-content/35" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search mail"
                  aria-label="Search messages"
                  className="h-11 w-full rounded-full border-0 bg-field pl-10 pr-4 text-base text-base-content placeholder:text-base-content/35 focus:outline-none focus:ring-2 focus:ring-primary/60 sm:text-sm"
                />
              </label>
            </div>

            {warning && (
              <div className="mx-3 mt-3 rounded-[16px] bg-warning-soft px-3 py-2 text-[11px] leading-relaxed text-warning">
                {warning}
              </div>
            )}
            {error && (
              <div className="mx-3 mt-3 rounded-[16px] bg-error-soft px-3 py-2 text-[11px] leading-relaxed text-error">
                {error}
              </div>
            )}

            <div className="p-2.5 sm:p-3">
              {listLoading && messages.length === 0 ? (
                <div className="space-y-2 p-1">
                  {[0, 1, 2, 3].map((item) => (
                    <div
                      key={item}
                      className="h-[78px] animate-pulse rounded-[20px] bg-tint"
                    />
                  ))}
                </div>
              ) : visible.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-[18px] bg-field text-base-content/30">
                    {folder === 'sent' ? (
                      <FaPaperPlane className="h-4 w-4" />
                    ) : (
                      <FaInbox className="h-4 w-4" />
                    )}
                  </span>
                  <p className="text-sm font-medium text-base-content/65">
                    {needle
                      ? 'No messages match your search'
                      : folder === 'sent'
                        ? 'Nothing sent yet'
                        : 'Your inbox is empty'}
                  </p>
                  <p className="text-xs leading-relaxed text-base-content/40">
                    {needle
                      ? 'Try another name, address or subject.'
                      : folder === 'sent'
                        ? 'Compose a message and it appears here.'
                        : 'New mail on this address shows up here.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {visible.map((entry) => {
                    const person = parseAddress(entry.from);
                    const isUnread =
                      entry.direction === 'inbound' && !entry.read;
                    const active =
                      selected?.id === entry.id &&
                      selected.direction === entry.direction;
                    return (
                      <motion.button
                        key={`${entry.direction}:${entry.id}`}
                        type="button"
                        onClick={() => void openMessage(entry)}
                        whileTap={{ scale: 0.99 }}
                        className={`w-full rounded-[20px] px-3.5 py-3 text-left transition-colors ${
                          active ? 'bg-primary-soft' : 'hover:bg-tint'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          {isUnread && (
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 shrink-0 rounded-full bg-primary"
                            />
                          )}
                          <span
                            className={`min-w-0 flex-1 truncate text-[13px] sm:text-sm ${
                              isUnread
                                ? 'font-semibold text-base-content'
                                : 'font-medium text-base-content/75'
                            }`}
                          >
                            {entry.direction === 'outbound'
                              ? `To ${entry.to.join(', ') || 'recipient'}`
                              : person.name || person.address}
                          </span>
                          {entry.attachments.length > 0 && (
                            <FaPaperclip className="h-2.5 w-2.5 shrink-0 text-base-content/30" />
                          )}
                          <span className="shrink-0 text-[11px] text-base-content/40">
                            {timeLabel(entry.createdAt)}
                          </span>
                        </div>
                        <p
                          className={`mt-0.5 truncate text-[13px] sm:text-sm ${
                            isUnread
                              ? 'font-semibold text-base-content'
                              : 'text-base-content/70'
                          }`}
                        >
                          {entry.subject}
                        </p>
                        <p className="mt-1 line-clamp-1 text-xs text-base-content/40 sm:mt-0.5">
                          {entry.preview ||
                            (entry.direction === 'outbound'
                              ? `From ${currentMailbox?.address ?? ''}`
                              : 'Open to read this message')}
                        </p>
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section
            className={`min-w-0 flex-col rounded-[28px] bg-card ${
              selected ? 'flex' : 'hidden md:flex'
            }`}
          >
            {!selected ? (
              <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
                <span className="grid h-16 w-16 place-items-center rounded-[22px] bg-primary-soft text-primary">
                  <FaEnvelope className="h-6 w-6" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-base-content/75">
                    Select a message to read
                  </p>
                  <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-base-content/45">
                    Your mail is private to you and the people you allowlist.
                  </p>
                </div>
              </div>
            ) : detailLoading || !detail || !sender ? (
              <div className="space-y-4 p-4 sm:p-5">
                <div className="h-7 w-2/3 animate-pulse rounded-full bg-tint" />
                <div className="flex items-center gap-3">
                  <div className="h-11 w-11 animate-pulse rounded-full bg-tint" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-1/3 animate-pulse rounded-full bg-tint" />
                    <div className="h-3 w-1/2 animate-pulse rounded-full bg-tint" />
                  </div>
                </div>
                <div className="h-[420px] animate-pulse rounded-[22px] bg-tint" />
              </div>
            ) : (
              <>
                <div className="flex items-start gap-2 border-b border-line px-3 py-3.5 sm:px-5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      setDetail(null);
                    }}
                    aria-label="Back to messages"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-field text-base-content/60 transition-colors hover:bg-tint-strong hover:text-base-content lg:hidden"
                  >
                    <FaArrowLeft className="h-3.5 w-3.5" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-base font-semibold leading-snug text-base-content sm:text-lg">
                      {detail.subject}
                    </h2>
                    {detail.direction === 'outbound' && (
                      <p className="mt-0.5 truncate text-[11px] text-base-content/40">
                        Sent from {detail.mailbox}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={reply}
                    className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-field px-4 text-xs font-semibold text-base-content/75 transition-colors hover:bg-tint-strong hover:text-base-content"
                  >
                    <FaReply className="h-3 w-3" /> Reply
                  </button>
                </div>

                <div className="px-4 py-4 sm:px-5 sm:py-5">
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      style={{
                        backgroundColor: colorFor(
                          sender.name || sender.address,
                        ),
                      }}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
                    >
                      {initials(sender.name || sender.address)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-base-content">
                        {sender.name}
                      </p>
                      <p className="truncate text-xs text-base-content/45">
                        {sender.address}
                      </p>
                      <p className="mt-1 break-words text-[11px] leading-relaxed text-base-content/40">
                        to {detail.to.join(', ') || '—'}
                        {detail.cc.length > 0
                          ? ` · cc ${detail.cc.join(', ')}`
                          : ''}
                      </p>
                      <time
                        dateTime={detail.createdAt}
                        className="mt-1 block text-[11px] text-base-content/40 sm:hidden"
                      >
                        {fullDate(detail.createdAt)}
                      </time>
                    </div>
                    <time
                      dateTime={detail.createdAt}
                      className="hidden shrink-0 text-[11px] text-base-content/40 sm:block"
                    >
                      {fullDate(detail.createdAt)}
                    </time>
                  </div>

                  {detail.attachments.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {detail.attachments.map((attachment) => (
                        <a
                          key={attachment.id}
                          href={`/api/email/messages/${encodeURIComponent(
                            detail.id,
                          )}/attachments/${encodeURIComponent(attachment.id)}`}
                          className="inline-flex max-w-full items-center gap-2 rounded-full bg-field px-3 py-2 text-xs text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content"
                        >
                          <FaPaperclip className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {attachment.filename}
                          </span>
                          {attachment.size > 0 && (
                            <span className="shrink-0 text-base-content/35">
                              {formatSize(attachment.size)}
                            </span>
                          )}
                        </a>
                      ))}
                    </div>
                  )}

                  <div className="mt-5">
                    {detail.html ? (
                      <iframe
                        title={`Message: ${detail.subject}`}
                        sandbox=""
                        srcDoc={detail.html}
                        className="h-[min(62dvh,600px)] min-h-[320px] w-full rounded-[20px] border border-line bg-white sm:min-h-[360px]"
                      />
                    ) : (
                      <div className="whitespace-pre-wrap break-words rounded-[20px] bg-panel p-4 text-[15px] leading-relaxed text-base-content/80 sm:text-sm">
                        {detail.text || 'This message has no text content.'}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      {/* The site's floating action button style, for Compose on phones. */}
      <motion.button
        type="button"
        onClick={openCompose}
        whileTap={{ scale: 0.96 }}
        whileHover={{ y: -2 }}
        className={`fixed bottom-5 right-5 z-40 h-12 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content shadow-lg shadow-black/20 lg:hidden ${
          selected ? 'hidden' : 'inline-flex'
        }`}
      >
        <FaPen className="h-3.5 w-3.5" /> Compose
      </motion.button>

      {compose && (
        <Compose
          mailboxes={mailboxes}
          initial={compose}
          onClose={() => setCompose(null)}
          onSent={handleSent}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 z-[100] max-w-[calc(100vw-2rem)] -translate-x-1/2 truncate rounded-full bg-card px-4 py-2.5 text-sm text-base-content shadow-2xl ring-1 ring-line lg:bottom-6"
        >
          {toast}
        </div>
      )}
    </div>
  );
};

export default EmailPage;
