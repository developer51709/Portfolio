import { FormEvent, useCallback, useEffect, useState } from 'react';
import { FaKey, FaPlus, FaShareAlt, FaTrash } from 'react-icons/fa';
import type { LanyardListResponse } from '../../interfaces/admin';
import type { AdminPageProps } from './types';
import {
  Banner,
  Section,
  SaveRow,
  api,
  inputClass,
  labelClass,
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
    <div className="space-y-6">
      <form onSubmit={onSubmit}>
        <Section
          icon={<FaShareAlt className="w-4 h-4" />}
          title="Social handles"
          description="The links shown on the site. Empty means the repository config value is used."
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.keys(form.social).map((key) => (
              <label key={key} className="block">
                <span className="block text-[11px] text-base-content/45 mb-1">
                  {socialLabel(key)}
                </span>
                <input
                  className={inputClass}
                  value={form.social[key] ?? ''}
                  placeholder={
                    ((CONFIG.social ?? {}) as Record<string, string>)[key] ?? ''
                  }
                  onChange={(event) =>
                    set({
                      social: {
                        ...form.social,
                        [key]: event.target.value,
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>

          <div className="mt-4">
            <SaveRow saving={saving} savedAt={savedAt} label="Save socials" />
          </div>
        </Section>
      </form>

      <Section
        icon={<FaKey className="w-4 h-4" />}
        title="Lanyard KV"
        description="Edits the key-value store Lanyard exposes with your presence."
      >
        {!lanyard.keyConfigured ? (
          <p className="text-xs text-base-content/50">
            Add <code>LANYARD_API_KEY</code> to the server environment (DM the
            Lanyard bot with <code>/apikey</code>) to manage keys here.
          </p>
        ) : !lanyard.userId ? (
          <p className="text-xs text-base-content/50">
            Set your Discord user id on the Site page and save, then the keys
            will load.
          </p>
        ) : (
          <div className="space-y-4">
            {kvError && <Banner tone="error">{kvError}</Banner>}

            {kvLoading && !kv ? (
              <div className="animate-pulse rounded-xl bg-base-content/10 h-20 w-full" />
            ) : kv && kv.keys.length > 0 ? (
              <div className="space-y-2">
                {kv.keys.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-start gap-3 glass-surface rounded-xl px-3 py-2.5"
                  >
                    <code className="text-xs text-primary flex-shrink-0 pt-0.5">
                      {entry.key}
                    </code>
                    <span className="text-xs text-base-content/70 flex-1 break-all whitespace-pre-wrap">
                      {entry.value || (
                        <span className="text-base-content/30">(empty)</span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({ key: entry.key, value: entry.value })
                      }
                      className="btn btn-xs btn-ghost rounded-full text-base-content/60 flex-shrink-0"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteKv(entry.key)}
                      disabled={kvBusy === entry.key}
                      aria-label={`Delete ${entry.key}`}
                      className="btn btn-xs btn-ghost rounded-full text-error/80 flex-shrink-0"
                    >
                      <FaTrash className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-base-content/40">
                No keys yet. Add one below.
              </p>
            )}

            <form
              onSubmit={saveKv}
              className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end"
            >
              <label className="block">
                <span className={labelClass}>Key</span>
                <input
                  className={inputClass}
                  value={draft.key}
                  placeholder="location"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      key: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="block">
                <span className={labelClass}>Value</span>
                <input
                  className={inputClass}
                  value={draft.value}
                  maxLength={30000}
                  placeholder="United Kingdom"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      value: event.target.value,
                    }))
                  }
                />
              </label>
              <button
                type="submit"
                disabled={!draft.key.trim() || Boolean(kvBusy)}
                className="btn btn-sm btn-primary gap-2 rounded-full"
              >
                <FaPlus className="w-3 h-3" /> Save key
              </button>
            </form>
          </div>
        )}
      </Section>
    </div>
  );
};

export default SocialsPage;
