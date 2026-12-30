import { FormEvent, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  FaCheck,
  FaEnvelope,
  FaPaperPlane,
  FaPen,
  FaTimes,
} from 'react-icons/fa';
import type { EmailMailbox } from '../../interfaces/email';
import {
  Portal,
  PrimaryButton,
  api,
  bouncy,
  message,
  spring,
} from '../admin-page/ui';

export interface ComposeDraft {
  mailbox: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  branded: boolean;
  inReplyTo?: string;
}

interface ComposeProps {
  mailboxes: EmailMailbox[];
  initial: ComposeDraft;
  onClose: () => void;
  onSent: (mailboxAddress: string) => void;
}

const fieldClass =
  'w-full rounded-[16px] border-0 bg-field px-4 text-base text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary sm:text-sm';

const Compose = ({ mailboxes, initial, onClose, onSent }: ComposeProps) => {
  const [mailbox, setMailbox] = useState(initial.mailbox);
  const [to, setTo] = useState(initial.to);
  const [cc, setCc] = useState(initial.cc);
  const [showCc, setShowCc] = useState(Boolean(initial.cc));
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [branded, setBranded] = useState(initial.branded);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const reply = Boolean(initial.inReplyTo);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (tab !== 'preview') return;
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await api<{ html: string }>('/api/email/preview', {
            method: 'POST',
            body: JSON.stringify({ mailbox, subject, body, branded }),
          });
          if (cancelled) return;
          setPreviewHtml(result.html);
        } catch (err) {
          if (!cancelled) setPreviewError(message(err));
        } finally {
          if (!cancelled) setPreviewLoading(false);
        }
      })();
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, mailbox, subject, body, branded]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      await api<{ id: string }>('/api/email/send', {
        method: 'POST',
        body: JSON.stringify({
          mailbox,
          to,
          cc,
          subject,
          body,
          branded,
          inReplyTo: initial.inReplyTo,
        }),
      });
      onSent(mailbox);
      onClose();
    } catch (err) {
      setError(message(err));
    } finally {
      setSending(false);
    }
  };

  const activeMailbox = mailboxes.find((entry) => entry.address === mailbox);

  const tabs = (
    <>
      <button
        type="button"
        onClick={() => setTab('write')}
        aria-pressed={tab === 'write'}
        className={`h-9 flex-1 rounded-full px-3.5 text-xs font-semibold transition-colors sm:flex-none ${
          tab === 'write'
            ? 'bg-primary text-primary-content'
            : 'text-base-content/60 hover:text-base-content'
        }`}
      >
        Write
      </button>
      <button
        type="button"
        onClick={() => setTab('preview')}
        aria-pressed={tab === 'preview'}
        className={`h-9 flex-1 rounded-full px-3.5 text-xs font-semibold transition-colors sm:flex-none ${
          tab === 'preview'
            ? 'bg-primary text-primary-content'
            : 'text-base-content/60 hover:text-base-content'
        }`}
      >
        Preview
      </button>
    </>
  );

  return (
    <Portal>
      <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4">
        <motion.button
          type="button"
          aria-label="Close compose"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="scrim absolute inset-0 cursor-default"
        />
        <motion.form
          onSubmit={send}
          role="dialog"
          aria-modal="true"
          aria-label={reply ? 'Reply to message' : 'New message'}
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={spring}
          className="relative z-10 flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[28px] bg-card shadow-[0_32px_80px_-32px_rgba(0,0,0,0.7)] sm:max-h-[88dvh] sm:rounded-[28px]"
        >
          <header className="border-b border-line px-4 py-3.5 sm:px-5">
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary">
                {reply ? (
                  <FaEnvelope className="h-3.5 w-3.5" />
                ) : (
                  <FaPen className="h-3.5 w-3.5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[17px] font-bold leading-tight text-base-content">
                  {reply ? 'Reply' : 'New message'}
                </h2>
                <p className="truncate text-[11px] text-base-content/40">
                  {activeMailbox
                    ? `${activeMailbox.name} · ${activeMailbox.address}`
                    : mailbox}
                </p>
              </div>
              <div className="hidden items-center gap-1 rounded-full bg-field p-1 sm:flex">
                {tabs}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close compose"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-base-content/50 transition-colors hover:bg-field hover:text-base-content"
              >
                <FaTimes className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-3 flex w-full items-center gap-1 rounded-full bg-field p-1 sm:hidden">
              {tabs}
            </div>
          </header>

          {tab === 'write' ? (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5">
              <div className="flex items-center gap-3 rounded-[16px] bg-field px-4">
                <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  From
                </span>
                <select
                  value={mailbox}
                  onChange={(event) => setMailbox(event.target.value)}
                  className="h-12 min-w-0 flex-1 appearance-none bg-transparent text-base font-medium text-base-content focus:outline-none sm:text-sm"
                  aria-label="Send from mailbox"
                >
                  {mailboxes.map((entry) => (
                    <option key={entry.id} value={entry.address}>
                      {entry.name} — {entry.address}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <input
                  className={`${fieldClass} h-12 min-w-0 flex-1`}
                  value={to}
                  onChange={(event) => setTo(event.target.value)}
                  placeholder="To · name@example.com"
                  aria-label="To"
                  required
                  autoFocus
                />
                {!showCc && (
                  <button
                    type="button"
                    onClick={() => setShowCc(true)}
                    className="h-12 shrink-0 rounded-full px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary-soft"
                  >
                    Cc
                  </button>
                )}
              </div>

              {showCc && (
                <input
                  className={`${fieldClass} h-12`}
                  value={cc}
                  onChange={(event) => setCc(event.target.value)}
                  placeholder="Cc · separate addresses with commas"
                  aria-label="Cc"
                />
              )}

              <input
                className={`${fieldClass} h-12`}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Subject"
                aria-label="Subject"
                maxLength={200}
                required
              />

              <textarea
                className={`${fieldClass} min-h-[13rem] resize-y py-3 leading-relaxed sm:min-h-[15rem]`}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder="Write your message…"
                aria-label="Message"
                maxLength={20_000}
                required
              />

              <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-1 pt-1">
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Style
                </span>
                <div className="flex rounded-full bg-field p-1">
                  <button
                    type="button"
                    onClick={() => setBranded(true)}
                    aria-pressed={branded}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                      branded
                        ? 'bg-primary text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    {branded && <FaCheck className="h-2.5 w-2.5" />}
                    Branded
                  </button>
                  <button
                    type="button"
                    onClick={() => setBranded(false)}
                    aria-pressed={!branded}
                    className={`h-9 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                      !branded
                        ? 'bg-primary text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    Plain text
                  </button>
                </div>
                <span className="w-full text-xs leading-relaxed text-base-content/40 sm:w-auto sm:text-[11px]">
                  Branded uses your site colours and sender signature.
                </span>
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto bg-base-100 p-3 sm:p-6">
              {previewLoading && !previewHtml ? (
                <div className="flex h-[min(60dvh,540px)] min-h-[320px] items-center justify-center rounded-[20px] border border-line bg-card text-xs text-base-content/40 sm:min-h-[420px]">
                  Rendering preview…
                </div>
              ) : previewError ? (
                <p className="rounded-[20px] bg-error-soft px-4 py-3 text-sm text-error">
                  {previewError}
                </p>
              ) : (
                <iframe
                  title="Email preview"
                  sandbox=""
                  srcDoc={previewHtml}
                  className="h-[min(60dvh,560px)] min-h-[320px] w-full rounded-[20px] border border-line bg-white sm:min-h-[420px]"
                />
              )}
            </div>
          )}

          <footer className="flex flex-wrap items-center gap-2.5 border-t border-line px-4 py-3.5 sm:px-5">
            <PrimaryButton
              type="submit"
              disabled={
                sending || !to.trim() || !subject.trim() || !body.trim()
              }
              className="h-11 flex-1 px-5 sm:flex-none sm:px-6"
            >
              <FaPaperPlane className="h-3 w-3" />
              {sending ? 'Sending…' : reply ? 'Send reply' : 'Send'}
            </PrimaryButton>
            <motion.button
              type="button"
              onClick={onClose}
              whileTap={{ scale: 0.95 }}
              transition={bouncy}
              className="inline-flex h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium text-base-content/55 transition-colors hover:bg-field hover:text-base-content"
            >
              Discard
            </motion.button>
            {error && (
              <p
                role="alert"
                className="w-full text-xs leading-relaxed text-error"
              >
                {error}
              </p>
            )}
          </footer>
        </motion.form>
      </div>
    </Portal>
  );
};

export default Compose;
