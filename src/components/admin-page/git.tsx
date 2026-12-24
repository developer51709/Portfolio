import { FormEvent, useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  FaCheck,
  FaCodeBranch,
  FaCopy,
  FaExternalLinkAlt,
  FaGithub,
  FaGlobe,
  FaLock,
  FaPlus,
  FaSyncAlt,
  FaTrash,
  FaUserPlus,
} from 'react-icons/fa';
import type {
  GitAccessEntry,
  GitAdminState,
  GitAvailableRepo,
  GitAvailableReposResponse,
  GitScope,
  GitVisibility,
} from '../../interfaces/git';
import type { AdminPageProps } from './types';
import { PrimaryButton, Section, api, bouncy, message } from './ui';

const SCOPE_LABEL: Record<GitScope, string> = {
  read: 'Read only',
  write: 'Read and write',
};

const SCOPE_TONE: Record<GitScope, string> = {
  read: 'bg-primary-soft text-primary',
  write: 'bg-success-soft text-success',
};

const GitAdminPage = ({ onExpired, notify }: AdminPageProps) => {
  const [data, setData] = useState<GitAdminState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [available, setAvailable] = useState<GitAvailableRepo[]>([]);
  const [availableError, setAvailableError] = useState<string | null>(null);
  const [repoPick, setRepoPick] = useState('');

  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPrivate, setNewPrivate] = useState(true);
  const [newVisibility, setNewVisibility] = useState<GitVisibility>('private');

  const [accessRepoId, setAccessRepoId] = useState('');
  const [discordId, setDiscordId] = useState('');
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<GitScope>('read');

  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const state = await api<GitAdminState>('/api/admin/git');
      setData(state);
      setError(null);
      setAccessRepoId((current) =>
        state.repos.some((repo) => repo.id === current)
          ? current
          : (state.repos[0]?.id ?? ''),
      );
      if (state.configured.github) {
        try {
          const result = await api<GitAvailableReposResponse>(
            '/api/admin/git/repos',
          );
          setAvailable(result.repos);
          setAvailableError(null);
          setRepoPick((current) => {
            if (
              current &&
              result.repos.some((repo) => repo.fullName === current)
            ) {
              return current;
            }
            return (
              result.repos.find(
                (repo) =>
                  !state.repos.some(
                    (existing) =>
                      `${existing.owner}/${existing.name}`.toLowerCase() ===
                      repo.fullName.toLowerCase(),
                  ),
              )?.fullName ?? ''
            );
          });
        } catch (err) {
          setAvailable([]);
          setAvailableError(message(err));
        }
      } else {
        setAvailable([]);
      }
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

  const addSelectedRepo = async (event: FormEvent) => {
    event.preventDefault();
    if (!repoPick) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/admin/git/repos', {
        method: 'POST',
        body: JSON.stringify({ repo: repoPick }),
      });
      await load();
      notify('success', `${repoPick} added as a commission repo`);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const createRepo = async (event: FormEvent) => {
    event.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ repo: { owner: string; name: string } }>(
        '/api/admin/git/repos',
        {
          method: 'POST',
          body: JSON.stringify({
            create: true,
            name: newName.trim(),
            description: newDescription.trim(),
            private: newPrivate,
            visibility: newVisibility,
          }),
        },
      );
      setNewName('');
      setNewDescription('');
      setNewVisibility('private');
      await load();
      notify(
        'success',
        `${result.repo.owner}/${result.repo.name} created and added`,
      );
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const setRepoVisibility = async (
    repo: { id: string; owner: string; name: string },
    next: GitVisibility,
  ) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/git/repos/${encodeURIComponent(repo.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ visibility: next }),
      });
      await load();
      notify(
        'success',
        `${repo.owner}/${repo.name} is now ${
          next === 'public' ? 'public on the git subdomain' : 'private'
        }`,
      );
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const removeRepo = async (id: string, name: string) => {
    if (
      !window.confirm(
        `Remove ${name} from commission access? The GitHub repository and its files stay untouched.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/git/repos/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await load();
      notify('success', `${name} removed from commission repos`);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const addAccess = async (event: FormEvent) => {
    event.preventDefault();
    if (!accessRepoId) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/admin/git/access', {
        method: 'POST',
        body: JSON.stringify({
          repoId: accessRepoId,
          discordId: discordId.trim(),
          label: label.trim(),
          scope,
        }),
      });
      setDiscordId('');
      setLabel('');
      setScope('read');
      await load();
      notify('success', 'Client access added');
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const setAccessScope = async (entry: GitAccessEntry, next: GitScope) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/git/access/${encodeURIComponent(entry.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ scope: next }),
      });
      await load();
      notify('success', `Access set to ${SCOPE_LABEL[next].toLowerCase()}`);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const removeAccess = async (id: string, name: string) => {
    if (!window.confirm(`Remove ${name || 'this client'}'s access?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/git/access/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await load();
      notify('success', 'Client access removed');
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const copyGitUrl = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.gitUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy the git page URL.');
    }
  };

  if (loading && !data) {
    return (
      <div className="h-48 w-full animate-pulse rounded-[28px] bg-tint-strong" />
    );
  }
  if (!data) return null;

  const added = new Set(
    data.repos.map((repo) => `${repo.owner}/${repo.name}`.toLowerCase()),
  );
  const unadded = available.filter(
    (repo) => !added.has(repo.fullName.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <Section
        icon={<FaGithub className="h-4 w-4" />}
        title="GitHub connection"
        description="Commission repos stay in your GitHub account. Clients reach them through this site using the server token."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              GitHub API
            </p>
            <p className="mt-2 flex items-center gap-2 text-sm font-medium text-base-content">
              <span
                className={`h-2 w-2 rounded-full ${
                  data.configured.github ? 'bg-success' : 'bg-warning'
                }`}
              />
              {data.configured.github ? 'Token configured' : 'Not configured'}
            </p>
            <p className="mt-1 text-xs text-base-content/45">GITHUB_TOKEN</p>
          </div>
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              GitHub account
            </p>
            <p className="mt-2 truncate text-sm font-medium text-base-content">
              {data.account?.login ?? 'Unavailable'}
            </p>
            <p className="mt-1 truncate text-xs text-base-content/45">
              {data.account?.name || 'Token owner'}
            </p>
          </div>
          <div className="rounded-[20px] bg-field p-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Client portal
            </p>
            <a
              href={data.gitUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              <span className="truncate">{data.gitUrl}</span>
              <FaExternalLinkAlt className="h-3 w-3 shrink-0" />
            </a>
            <p className="mt-1 text-xs text-base-content/45">
              Discord sign-in for clients
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-[20px] bg-row px-4 py-3">
          <span className="text-xs text-base-content/50">Git subdomain</span>
          <a
            href={data.gitUrl}
            target="_blank"
            rel="noreferrer"
            className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          >
            {data.gitUrl}
            <FaExternalLinkAlt className="h-3 w-3" />
          </a>
          <button
            type="button"
            onClick={() => void copyGitUrl()}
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

        {(data.error || availableError) && (
          <div className="mt-4 rounded-[20px] bg-warning-soft px-4 py-3 text-xs leading-relaxed text-warning">
            {data.error && <p>{data.error}</p>}
            {availableError && <p>{availableError}</p>}
          </div>
        )}
        {!data.configured.github && (
          <div className="mt-4 rounded-[20px] bg-warning-soft px-4 py-3 text-xs leading-relaxed text-warning">
            Add <code>GITHUB_TOKEN</code> to the server <code>.env</code> with
            read and write access to repositories. Also add{' '}
            <code>https://git.nyxen.dev/api/git/callback</code> to the Discord
            application&apos;s OAuth2 redirects.
          </div>
        )}
      </Section>

      <Section
        icon={<FaPlus className="h-4 w-4" />}
        title="Commission repos"
        description="Pick a repo from your GitHub account or create a new one, choose whether anyone can read and clone it on the git subdomain, then grant clients access."
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={addSelectedRepo} className="grid gap-3">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Add an existing repo
            </p>
            {unadded.length > 0 ? (
              <select
                value={repoPick}
                onChange={(event) => setRepoPick(event.target.value)}
                aria-label="GitHub repository"
                className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
              >
                <option value="">Choose a repository</option>
                {unadded.map((repo) => (
                  <option key={repo.fullName} value={repo.fullName}>
                    {repo.fullName}
                    {repo.private ? ' (private)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <p className="rounded-[16px] bg-field px-4 py-3 text-xs leading-relaxed text-base-content/45">
                {available.length > 0
                  ? 'Every repository in your GitHub account is already a commission repo.'
                  : 'No repositories could be listed. Check GITHUB_TOKEN, or create a new repo below.'}
              </p>
            )}
            <PrimaryButton
              type="submit"
              disabled={busy || !repoPick}
              className="w-full"
            >
              <FaPlus className="h-3 w-3" />
              Add selected repo
            </PrimaryButton>
          </form>

          <form onSubmit={createRepo} className="grid gap-3">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              Create a new repo
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="repo-name"
                maxLength={100}
                aria-label="New repository name"
              />
              <input
                className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                value={newDescription}
                onChange={(event) => setNewDescription(event.target.value)}
                placeholder="Description (optional)"
                maxLength={200}
                aria-label="New repository description"
              />
            </div>
            <label className="flex items-center gap-2.5 px-1 text-xs text-base-content/60">
              <input
                type="checkbox"
                checked={newPrivate}
                onChange={(event) => setNewPrivate(event.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              Private GitHub repository (recommended for commissions)
            </label>
            <label className="flex items-center gap-2.5 px-1 text-xs text-base-content/60">
              <input
                type="checkbox"
                checked={newVisibility === 'public'}
                onChange={(event) =>
                  setNewVisibility(event.target.checked ? 'public' : 'private')
                }
                className="h-4 w-4 accent-primary"
              />
              Public on the git subdomain (anyone can read and clone)
            </label>
            <PrimaryButton
              type="submit"
              disabled={busy || !newName.trim()}
              className="w-full"
            >
              <FaCodeBranch className="h-3 w-3" />
              {newPrivate ? 'Create private repo' : 'Create public repo'}
            </PrimaryButton>
          </form>
        </div>
      </Section>

      <Section
        icon={<FaUserPlus className="h-4 w-4" />}
        title="Client access"
        description="Private repos need a Discord grant to read. Public repos can be read and cloned by anyone, even when the GitHub repo is private. Write scope allows file edits and git push."
      >
        {data.repos.length === 0 ? (
          <p className="rounded-[20px] bg-field px-4 py-6 text-center text-xs text-base-content/45">
            No commission repos yet. Add one above to start granting access.
          </p>
        ) : (
          <div className="space-y-3">
            {data.repos.map((repo) => (
              <motion.div
                key={repo.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={bouncy}
                className="rounded-[22px] bg-row p-4"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary">
                    <FaCodeBranch className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-base-content">
                      {repo.owner}/{repo.name}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-base-content/45">
                      <span className="inline-flex items-center gap-1">
                        {repo.visibility === 'public' ? (
                          <FaGlobe className="h-2.5 w-2.5" />
                        ) : (
                          <FaLock className="h-2.5 w-2.5" />
                        )}
                        {repo.visibility === 'public'
                          ? 'Public on git subdomain'
                          : 'Private'}
                      </span>
                      <span>·</span>
                      <span>GitHub {repo.private ? 'private' : 'public'}</span>
                      <span>·</span>
                      <span>Default branch {repo.defaultBranch}</span>
                    </p>
                    {repo.description && (
                      <p className="mt-1 truncate text-xs text-base-content/50">
                        {repo.description}
                      </p>
                    )}
                  </div>
                  <select
                    value={repo.visibility}
                    disabled={busy}
                    onChange={(event) =>
                      void setRepoVisibility(
                        repo,
                        event.target.value as GitVisibility,
                      )
                    }
                    aria-label={`Visibility for ${repo.owner}/${repo.name}`}
                    title="Who can read and clone this repo on the git subdomain"
                    className="h-9 rounded-full border-0 bg-field px-3 text-xs text-base-content focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="private">Private</option>
                    <option value="public">Public</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void removeRepo(repo.id, `${repo.owner}/${repo.name}`)
                    }
                    disabled={busy}
                    aria-label={`Remove ${repo.owner}/${repo.name}`}
                    title="Remove from commission repos"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-error/75 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-40"
                  >
                    <FaTrash className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-3 grid gap-2">
                  {repo.access.length === 0 ? (
                    <p className="rounded-[16px] bg-field px-3.5 py-3 text-xs text-base-content/40">
                      {repo.visibility === 'public'
                        ? 'No client write access yet. Anyone can read and clone this public repo.'
                        : 'No client access yet. Add a Discord ID below.'}
                    </p>
                  ) : (
                    repo.access.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-center gap-2.5 rounded-[16px] bg-field px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-base-content">
                            {entry.label || 'Client'}
                          </p>
                          <p className="truncate font-mono text-[10px] text-base-content/40">
                            Discord ID {entry.discordId}
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            SCOPE_TONE[entry.scope]
                          }`}
                        >
                          {SCOPE_LABEL[entry.scope]}
                        </span>
                        <select
                          value={entry.scope}
                          disabled={busy}
                          onChange={(event) =>
                            void setAccessScope(
                              entry,
                              event.target.value as GitScope,
                            )
                          }
                          aria-label={`Access for ${entry.label || entry.discordId}`}
                          className="h-8 rounded-full border-0 bg-row px-2.5 text-xs text-base-content focus:outline-none focus:ring-2 focus:ring-primary"
                        >
                          <option value="read">Read only</option>
                          <option value="write">Read and write</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            void removeAccess(
                              entry.id,
                              entry.label || entry.discordId,
                            )
                          }
                          disabled={busy}
                          aria-label={`Remove ${entry.label || entry.discordId}`}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-error/75 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-40"
                        >
                          <FaTrash className="h-3 w-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        )}

        {data.repos.length > 0 && (
          <form
            onSubmit={addAccess}
            className="mt-5 grid gap-3 rounded-[22px] bg-field p-4"
          >
            <p className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
              <FaUserPlus className="h-3 w-3" /> Grant client access
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Repository
                </span>
                <select
                  value={accessRepoId}
                  onChange={(event) => setAccessRepoId(event.target.value)}
                  className="h-11 w-full rounded-[14px] border-0 bg-row px-3.5 text-sm text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                >
                  {data.repos.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.owner}/{repo.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Discord ID
                </span>
                <input
                  className="h-11 w-full rounded-[14px] border-0 bg-row px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                  value={discordId}
                  onChange={(event) => setDiscordId(event.target.value)}
                  placeholder="123456789012345678"
                  inputMode="numeric"
                  maxLength={25}
                  required
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Client name
                </span>
                <input
                  className="h-11 w-full rounded-[14px] border-0 bg-row px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder="Alex"
                  maxLength={60}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
                  Access
                </span>
                <select
                  value={scope}
                  onChange={(event) => setScope(event.target.value as GitScope)}
                  className="h-11 w-full rounded-[14px] border-0 bg-row px-3.5 text-sm text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
                >
                  <option value="read">Read only</option>
                  <option value="write">Read and write</option>
                </select>
              </label>
            </div>
            <PrimaryButton
              type="submit"
              disabled={busy || !accessRepoId || !discordId.trim()}
              className="w-full sm:w-auto sm:justify-self-start"
            >
              <FaUserPlus className="h-3 w-3" />
              Add client access
            </PrimaryButton>
          </form>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-[20px] bg-primary-soft px-4 py-3 text-xs leading-relaxed text-primary">
          <FaSyncAlt className="h-3 w-3 shrink-0" />
          Access changes apply on the next request. Removing a client ends both
          the web page and git CLI access at once.
        </div>
      </Section>
    </div>
  );
};

export default GitAdminPage;
