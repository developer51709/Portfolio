import { FormEvent, useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { FaKey, FaPlus, FaShareAlt, FaTrash } from 'react-icons/fa';
import type { LanyardListResponse } from '../../interfaces/admin';
import type { AdminPageProps } from './types';
import {
  Field,
  PrimaryButton,
  SaveRow,
  Section,
  api,
  bouncy,
  message,
  socialLabel,
} from './ui';

const SocialsPage = ({
  form,
  set,
  save,
  saving,
  savedAt,
  settings,
  onExpired,
  notify,
}: AdminPageProps) => {
  const lanyard = settings.integrations.lanyard;

  const [kv, setKv] = useState<LanyardListResponse | null>(null);
  const [kvError, setKvError] = useState<string | null>(null);
  const [kvLoading, setKvLoading] = useState(false);
  const [kvBusy, setKvBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState({ key: '', value: '' });

  const loadKv = useCallback(async () => {
    setKvLoading(true);
    setKvError(null);
    try {
      setKv(await api<LanyardListResponse>('/api/admin/lanyard/kv'));
    } catch (err) {
      setKv(null);
      if (!onExpired(err)) setKvError(message(err));
    } finally {
      setKvLoading(false);
    }
  }, [onExpired]);

  // Key management needs both the API key and the Discord id to read.
  useEffect(() => {
    if (lanyard.keyConfigured && lanyard.userId) void loadKv();
  }, [lanyard.keyConfigured, lanyard.userId, loadKv]);

  useEffect(() => {
    if (kvError) notify('error', kvError);
  }, [kvError, notify]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({ social: form.social });
  };

  const saveKv = async (event: FormEvent) => {
    event.preventDefault();
    const key = draft.key.trim();
    if (!key) return;
    setKvBusy(key);
    setKvError(null);
    try {
      await api(`/api/admin/lanyard/kv/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify({ value: draft.value }),
      });
      setDraft({ key: '', value: '' });
      await loadKv();
    } catch (err) {
      if (!onExpired(err)) setKvError(message(err));
    } finally {
      setKvBusy(null);
    }
  };

  const deleteKv = async (key: string) => {
    if (!window.confirm(`Delete the Lanyard key “${key}”?`)) return;
    setKvBusy(key);
    setKvError(null);
    try {
      await api(`/api/admin/lanyard/kv/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      await loadKv();
    } catch (err) {
      if (!onExpired(err)) setKvError(message(err));
    } finally {
      setKvBusy(null);
    }
  };

  return (
    <div className="grid gap-5">
      <form onSubmit={onSubmit}>
        <Section
          icon={<FaShareAlt className="w-5 h-5" />}
          title="Social handles"
          description="The links shown on the site. Empty means the repository config value is used."
        >
          <div className="grid gap-3.5 sm:grid-cols-2">
            {Object.keys(form.social).map((key) => (
              <Field
                key={key}
                label={socialLabel(key)}
                value={form.social[key] ?? ''}
                placeholder={
                  ((CONFIG.social ?? {}) as Record<string, string>)[key] ?? ''
                }
                onChange={(value) =>
                  set({
                    social: {
                      ...form.social,
                      [key]: value,
                    },
                  })
                }
              />
            ))}
          </div>

          <div className="mt-5">
            <SaveRow saving={saving} savedAt={savedAt} label="Save socials" />
          </div>
        </Section>
      </form>

      <Section
        icon={<FaKey className="w-5 h-5" />}
        title="Lanyard KV"
        description="Edits the key-value store Lanyard exposes with your presence."
      >
        {!lanyard.keyConfigured ? (
          <p className="rounded-[20px] bg-field px-4 py-3.5 text-xs leading-relaxed text-base-content/50">
            Add <code>LANYARD_API_KEY</code> to the server environment (DM the
            Lanyard bot with <code>/apikey</code>) to manage keys here.
          </p>
        ) : !lanyard.userId ? (
          <p className="rounded-[20px] bg-field px-4 py-3.5 text-xs leading-relaxed text-base-content/50">
            Set your Discord user id on the Site page and save, then the keys
            will load.
          </p>
        ) : (
          <div className="grid gap-4">
            {kvLoading && !kv ? (
              <div className="h-20 w-full animate-pulse rounded-[20px] bg-tint-strong" />
            ) : kv && kv.keys.length > 0 ? (
              <div className="grid gap-2">
                {kv.keys.map((entry) => (
                  <motion.div
                    key={entry.key}
                    layout
                    transition={bouncy}
                    className="flex items-start gap-3 rounded-[20px] bg-row px-3 py-2.5"
                  >
                    <code className="flex-shrink-0 rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary">
                      {entry.key}
                    </code>
                    <span className="flex-1 whitespace-pre-wrap break-all text-xs leading-relaxed text-base-content/70">
                      {entry.value || (
                        <span className="text-base-content/30">(empty)</span>
                      )}
                    </span>
                    <motion.button
                      type="button"
                      onClick={() =>
                        setDraft({ key: entry.key, value: entry.value })
                      }
                      whileTap={{ scale: 0.92 }}
                      transition={bouncy}
                      className="flex-shrink-0 rounded-full px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:bg-tint hover:text-base-content"
                    >
                      Edit
                    </motion.button>
                    <motion.button
                      type="button"
                      onClick={() => void deleteKv(entry.key)}
                      disabled={kvBusy === entry.key}
                      aria-label={`Delete ${entry.key}`}
                      whileTap={{ scale: 0.9 }}
                      transition={bouncy}
                      className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-error/80 transition-colors hover:bg-error-soft disabled:opacity-50"
                    >
                      <FaTrash className="w-3 h-3" />
                    </motion.button>
                  </motion.div>
                ))}
              </div>
            ) : (
              <p className="rounded-[20px] bg-field px-4 py-3.5 text-xs text-base-content/40">
                No keys yet. Add one below.
              </p>
            )}

            {/* The panel sits on the page tone, not on the field tone the
                inputs use, so each box keeps an edge of its own. The value is a
                textarea: a bio or an address can run over several lines. */}
            <form
              onSubmit={saveKv}
              className="grid gap-3 rounded-[24px] bg-base-100 p-3"
            >
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <Field
                  label="Key"
                  value={draft.key}
                  placeholder="location"
                  onChange={(key) =>
                    setDraft((current) => ({ ...current, key }))
                  }
                />
                <Field
                  label="Value"
                  value={draft.value}
                  maxLength={30000}
                  multiline
                  placeholder="United Kingdom"
                  onChange={(value) =>
                    setDraft((current) => ({ ...current, value }))
                  }
                />
              </div>
              <div className="flex justify-end">
                <PrimaryButton
                  type="submit"
                  disabled={!draft.key.trim() || Boolean(kvBusy)}
                >
                  <FaPlus className="w-3 h-3" /> Save key
                </PrimaryButton>
              </div>
            </form>
          </div>
        )}
      </Section>
    </div>
  );
};

export default SocialsPage;
