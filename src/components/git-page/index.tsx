import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FaArrowLeft,
  FaBookOpen,
  FaCheck,
  FaCodeBranch,
  FaCopy,
  FaDiscord,
  FaExternalLinkAlt,
  FaFile,
  FaFolder,
  FaGlobe,
  FaKey,
  FaLink,
  FaLock,
  FaPlus,
  FaSave,
  FaSignOutAlt,
  FaSyncAlt,
  FaTag,
  FaTerminal,
  FaTrash,
} from 'react-icons/fa';
import type {
  GitFileResponse,
  GitHostingResponse,
  GitReadmeResponse,
  GitRelease,
  GitReleasesResponse,
  GitRepoAccess,
  GitReposResponse,
  GitSessionResponse,
  GitTreeEntry,
  GitTreeResponse,
} from '../../interfaces/git';
import { ApiError, api, message } from '../admin-page/ui';
import { highlightLines } from './code-highlight';
import GitMarkdownPreview from './markdown-preview';
import HostingPanel from './hosting-panel';
import SiteBackground from '../site-background';

const brandName = (): string => {
  const title = CONFIG.seo?.title ?? '';
  return title.split(/\s+[—|-]\s+/)[0]?.trim() || 'Nyxen';
};

const formatSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDate = (iso: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const isImagePath = (path: string): boolean =>
  /\.(png|jpe?g|gif|webp|svg|ico|avif)$/i.test(path);

type PreviewKind = 'markdown' | 'svg' | 'html';

const previewKindForPath = (path: string): PreviewKind | null => {
  const lower = path.toLowerCase();
  if (/\.(md|markdown|mdown|mkd|mdwn|mdx)$/.test(lower)) return 'markdown';
  if (/\.svg$/.test(lower)) return 'svg';
  if (/\.(html?|xhtml)$/.test(lower)) return 'html';
  return null;
};

const normalizeRepoRelative = (value: string): string => {
  const parts: string[] = [];
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
};

const parentRepoPath = (value: string): string => {
  const index = value.lastIndexOf('/');
  return index < 0 ? '' : value.slice(0, index);
};

const joinRepoPath = (folder: string, name: string): string =>
  folder ? `${folder}/${name}` : name;

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  ts: 'typescript',
  tsx: 'tsx',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  css: 'css',
  scss: 'scss',
  sass: 'sass',
  less: 'less',
  html: 'html',
  htm: 'html',
  vue: 'vue',
  xml: 'xml',
  svg: 'svg',
  json: 'json',
  jsonc: 'jsonc',
  json5: 'json5',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  md: 'markdown',
  markdown: 'markdown',
  diff: 'diff',
  patch: 'diff',
};

const languageForPath = (path: string): string => {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  return LANGUAGE_BY_EXTENSION[name.slice(dot + 1)] ?? '';
};

const rawFileUrl = (repoId: string, filePath: string): string =>
  `${window.location.origin}/api/git/repos/${encodeURIComponent(
    repoId,
  )}/raw?path=${encodeURIComponent(filePath)}`;

const resolveRepoPreviewUrl = (
  repoId: string,
  currentPath: string,
  url: string,
): string => {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('#')) return trimmed;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) return trimmed;
  const hashIndex = trimmed.indexOf('#');
  const hash = hashIndex >= 0 ? trimmed.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const pathPart = withoutHash.split('?')[0] ?? '';
  if (!pathPart) return hash;
  const target = pathPart.startsWith('/')
    ? normalizeRepoRelative(pathPart)
    : normalizeRepoRelative(`${parentRepoPath(currentPath)}/${pathPart}`);
  return target ? `${rawFileUrl(repoId, target)}${hash}` : hash;
};

const gitPortalBasePath = (): string => {
  const path = window.location.pathname;
  return path === '/git' || path.startsWith('/git/') ? '/git' : '';
};

const resolveRepoLinkUrl = (
  owner: string,
  name: string,
  currentPath: string,
  url: string,
): string => {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('#')) return trimmed;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) return trimmed;
  const hashIndex = trimmed.indexOf('#');
  const hash = hashIndex >= 0 ? trimmed.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const pathPart = withoutHash.split('?')[0] ?? '';
  if (!pathPart) return hash || trimmed;
  const target = pathPart.startsWith('/')
    ? normalizeRepoRelative(pathPart)
    : normalizeRepoRelative(`${parentRepoPath(currentPath)}/${pathPart}`);
  if (!target) return trimmed;
  const encoded = target.split('/').map(encodeURIComponent).join('/');
  return `${gitPortalBasePath()}/${encodeURIComponent(owner)}/${encodeURIComponent(
    name,
  )}/blob/${encoded}${hash}`;
};

const isValidEntryName = (name: string): boolean =>
  Boolean(name) &&
  name !== '.' &&
  name !== '..' &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes('\0');

interface GitPageProps {
  /** Route after the git base, e.g. '' for the landing page or 'owner/repo/releases'. */
  route: string;
  /** Navigate to another route inside the git portal. */
  onNavigate: (route: string) => void;
}

const GitPage = ({ route, onNavigate }: GitPageProps) => {
  const brand = brandName();
  const [session, setSession] = useState<GitSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [repos, setRepos] = useState<GitRepoAccess[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposLoaded, setReposLoaded] = useState(false);
  const [lookup, setLookup] = useState<{
    key: string;
    repo: GitRepoAccess | null;
    loading: boolean;
  }>({ key: '', repo: null, loading: false });

  const [treePath, setTreePath] = useState('');
  const [entries, setEntries] = useState<GitTreeEntry[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [readme, setReadme] = useState<{
    path: string;
    content: string;
  } | null>(null);

  const [file, setFile] = useState<GitFileResponse | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('code');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [releases, setReleases] = useState<GitRelease[]>([]);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releasesError, setReleasesError] = useState<string | null>(null);
  const releasesFor = useRef<string | null>(null);

  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const segments = useMemo(() => route.split('/').filter(Boolean), [route]);
  const repoRef = segments.length >= 2 ? `${segments[0]}/${segments[1]}` : '';
  const tabName = segments[2] ?? '';
  const blobPath = useMemo(() => {
    if (tabName !== 'blob') return '';
    const raw = segments
      .slice(3)
      .map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return segment;
        }
      })
      .join('/');
    return normalizeRepoRelative(raw);
  }, [segments, tabName]);
  const lookupKey = repoRef
    ? `${session?.authenticated ? 'in' : 'out'}:${repoRef.toLowerCase()}`
    : '';
  const selectedRepo = useMemo(() => {
    if (!repoRef) return null;
    const wanted = repoRef.toLowerCase();
    const listed = repos.find(
      (entry) => `${entry.owner}/${entry.name}`.toLowerCase() === wanted,
    );
    if (listed) return listed;
    return lookup.key === lookupKey ? lookup.repo : null;
  }, [repos, repoRef, lookup, lookupKey]);
  // Public and unlisted repositories are hosted outside this portal, so no
  // Hosting tab.
  const tab: 'code' | 'releases' | 'hosting' =
    tabName === 'releases'
      ? 'releases'
      : tabName === 'hosting'
        ? selectedRepo && selectedRepo.visibility !== 'private'
          ? 'code'
          : 'hosting'
        : 'code';

  const go = useCallback(
    (next: string) => {
      onNavigate(next.replace(/^\/+/, ''));
    },
    [onNavigate],
  );

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const handleAuthError = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      setSession((current) =>
        current ? { ...current, authenticated: false, user: null } : current,
      );
      setRepos([]);
      setFile(null);
      setEditing(false);
      return true;
    }
    return false;
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const data = await api<GitSessionResponse>('/api/git/session');
      setSession(data);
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
          ? 'That Discord account has no commission repos yet. Ask the owner to grant access to your Discord ID.'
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

  const loadRepos = useCallback(async () => {
    setReposLoading(true);
    setReposLoaded(false);
    try {
      const data = await api<GitReposResponse>('/api/git/repos');
      setRepos(data.repos);
      setError(null);
    } catch (err) {
      if (!handleAuthError(err)) setError(message(err));
    } finally {
      setReposLoading(false);
      setReposLoaded(true);
    }
  }, [handleAuthError]);

  const sessionReady = session !== null;
  useEffect(() => {
    if (!sessionReady) return;
    void loadRepos();
  }, [sessionReady, session?.authenticated, loadRepos]);

  // Unlisted repos are not in the public list, so load them by direct link.
  useEffect(() => {
    if (!sessionReady || !reposLoaded || !repoRef || selectedRepo) return;
    if (lookup.key === lookupKey) return;
    const key = lookupKey;
    setLookup({ key, repo: null, loading: true });
    void (async () => {
      try {
        const data = await api<{ repo: GitRepoAccess }>(
          `/api/git/repo?repo=${encodeURIComponent(repoRef)}`,
        );
        setLookup({ key, repo: data.repo, loading: false });
      } catch {
        setLookup({ key, repo: null, loading: false });
      }
    })();
  }, [sessionReady, reposLoaded, repoRef, selectedRepo, lookup.key, lookupKey]);

  const loadTree = useCallback(
    async (repoId: string, folder = '') => {
      setTreeLoading(true);
      setTreeError(null);
      setFile(null);
      setEditing(false);
      setSaveError(null);
      try {
        const data = await api<GitTreeResponse>(
          `/api/git/repos/${encodeURIComponent(repoId)}/tree${
            folder ? `?path=${encodeURIComponent(folder)}` : ''
          }`,
        );
        setEntries(data.entries);
        setTreePath(data.path);
      } catch (err) {
        if (!handleAuthError(err)) setTreeError(message(err));
      } finally {
        setTreeLoading(false);
      }
    },
    [handleAuthError],
  );

  const loadReadme = useCallback(async (repoId: string) => {
    try {
      const data = await api<GitReadmeResponse>(
        `/api/git/repos/${encodeURIComponent(repoId)}/readme`,
      );
      setReadme(
        data.path && data.content
          ? { path: data.path, content: data.content }
          : null,
      );
    } catch {
      setReadme(null);
    }
  }, []);

  const loadFile = useCallback(
    async (repoId: string, filePath: string, openEditor = false) => {
      setFileLoading(true);
      setTreeError(null);
      setSaveError(null);
      setEditing(false);
      try {
        const data = await api<GitFileResponse>(
          `/api/git/repos/${encodeURIComponent(repoId)}/file?path=${encodeURIComponent(filePath)}`,
        );
        setFile(data);
        setDraft(data.content ?? '');
        setCommitMessage(`Update ${data.path}`);
        setViewMode(previewKindForPath(data.path) ? 'preview' : 'code');
        if (
          openEditor &&
          !data.binary &&
          !data.tooLarge &&
          data.content !== null
        ) {
          setEditing(true);
        }
      } catch (err) {
        if (!handleAuthError(err)) setTreeError(message(err));
      } finally {
        setFileLoading(false);
      }
    },
    [handleAuthError],
  );

  // Load the tree and README, or the file named in a /blob/ route.
  const selectedRepoId = selectedRepo?.id ?? '';
  useEffect(() => {
    if (!selectedRepoId || tab !== 'code') return;
    setSaveError(null);
    setEditing(false);
    setTreeError(null);
    if (blobPath) {
      let cancelled = false;
      setReadme(null);
      void (async () => {
        await loadTree(selectedRepoId, parentRepoPath(blobPath));
        if (!cancelled) await loadFile(selectedRepoId, blobPath);
      })();
      return () => {
        cancelled = true;
      };
    }
    setTreePath('');
    setEntries([]);
    setReadme(null);
    void loadTree(selectedRepoId, '');
    void loadReadme(selectedRepoId);
  }, [selectedRepoId, tab, blobPath, loadTree, loadFile, loadReadme]);

  // Load releases when the Releases tab opens for a repo.
  useEffect(() => {
    if (!selectedRepo || tab !== 'releases') return;
    if (releasesFor.current === selectedRepo.id) return;
    releasesFor.current = selectedRepo.id;
    setReleasesLoading(true);
    setReleasesError(null);
    setReleases([]);
    void (async () => {
      try {
        const data = await api<GitReleasesResponse>(
          `/api/git/repos/${encodeURIComponent(selectedRepo.id)}/releases`,
        );
        setReleases(data.releases);
      } catch (err) {
        if (!handleAuthError(err)) setReleasesError(message(err));
      } finally {
        setReleasesLoading(false);
      }
    })();
  }, [selectedRepo, tab, handleAuthError]);

  // Refresh the Hosting tab's data is handled inside HostingPanel.

  const saveFile = useCallback(async () => {
    if (!selectedRepo || !file) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api(`/api/git/repos/${encodeURIComponent(selectedRepo.id)}/file`, {
        method: 'PUT',
        body: JSON.stringify({
          path: file.path,
          content: draft,
          message: commitMessage.trim() || `Update ${file.path}`,
          sha: file.sha,
          branch: file.ref,
        }),
      });
      await loadFile(selectedRepo.id, file.path);
      showToast('File saved');
    } catch (err) {
      if (!handleAuthError(err)) setSaveError(message(err));
    } finally {
      setSaving(false);
    }
  }, [
    selectedRepo,
    file,
    draft,
    commitMessage,
    loadFile,
    showToast,
    handleAuthError,
  ]);

  const createEntryIn = useCallback(
    async (folder: string, type: 'file' | 'dir') => {
      if (!selectedRepo) return;
      const label = type === 'dir' ? 'folder' : 'file';
      const value = window.prompt(
        `New ${label} name in ${folder || selectedRepo.name}`,
      );
      if (value === null) return;
      const name = value.trim();
      if (!isValidEntryName(name)) {
        showToast('Enter a name without slashes.');
        return;
      }
      try {
        await api(
          `/api/git/repos/${encodeURIComponent(selectedRepo.id)}/create`,
          {
            method: 'POST',
            body: JSON.stringify({
              path: joinRepoPath(folder, name),
              type,
              branch: selectedRepo.defaultBranch,
            }),
          },
        );
        await loadTree(selectedRepo.id, treePath);
        showToast(type === 'dir' ? 'Folder created' : 'File created');
      } catch (err) {
        if (!handleAuthError(err)) showToast(message(err));
      }
    },
    [selectedRepo, treePath, loadTree, handleAuthError, showToast],
  );

  const createToken = async () => {
    setTokenBusy(true);
    setError(null);
    try {
      const result = await api<{ token: string; hint: string }>(
        '/api/git/token',
        { method: 'POST' },
      );
      setNewToken(result.token);
      setSession((current) =>
        current
          ? {
              ...current,
              token: {
                configured: true,
                hint: result.hint,
                createdAt: new Date().toISOString(),
              },
            }
          : current,
      );
      showToast('CLI token created');
    } catch (err) {
      if (!handleAuthError(err)) setError(message(err));
    } finally {
      setTokenBusy(false);
    }
  };

  const revokeToken = async () => {
    if (
      !window.confirm(
        'Revoke your CLI token? Existing clones and pushes that use it will stop working.',
      )
    ) {
      return;
    }
    setTokenBusy(true);
    setError(null);
    try {
      await api('/api/git/token', { method: 'DELETE' });
      setNewToken(null);
      setSession((current) =>
        current
          ? {
              ...current,
              token: { configured: false, hint: '', createdAt: '' },
            }
          : current,
      );
      showToast('CLI token revoked');
    } catch (err) {
      if (!handleAuthError(err)) setError(message(err));
    } finally {
      setTokenBusy(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 1500);
      showToast(`${label} copied`);
    } catch {
      setError('Could not copy to the clipboard.');
    }
  };

  const signOut = async () => {
    try {
      await api('/api/git/logout', { method: 'POST' });
    } catch {
      // The session may already be gone; clearing the page still works.
    }
    setSession((current) =>
      current ? { ...current, authenticated: false, user: null } : current,
    );
    setRepos([]);
    setFile(null);
    releasesFor.current = null;
    setReleases([]);
  };

  const startSignIn = () => {
    window.location.href = '/api/git/login';
  };

  const crumbs = treePath ? treePath.split('/') : [];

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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="h-36 animate-pulse rounded-[24px] bg-tint-strong" />
            <div className="h-36 animate-pulse rounded-[24px] bg-tint-strong" />
            <div className="h-36 animate-pulse rounded-[24px] bg-tint-strong" />
          </div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4 py-10">
        <SiteBackground />
        <div className="relative z-10 w-full max-w-md rounded-[28px] bg-card p-6 text-center shadow-2xl sm:p-8">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-[20px] bg-primary text-xl font-bold text-primary-content">
            {brand.charAt(0).toUpperCase() || 'G'}
          </div>
          <h1 className="text-xl font-bold text-base-content">
            Could not open {brand} Git
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-base-content/55">
            {error ?? 'Reload the page to try again.'}
          </p>
        </div>
      </div>
    );
  }

  const hasWrite = selectedRepo?.scope === 'write';
  const filePreviewKind = file ? previewKindForPath(file.path) : null;
  const canPreviewFile =
    Boolean(filePreviewKind) &&
    file !== null &&
    !file.binary &&
    !file.tooLarge &&
    file.content !== null;
  const rawUrl =
    selectedRepo && file
      ? `/api/git/repos/${encodeURIComponent(
          selectedRepo.id,
        )}/raw?path=${encodeURIComponent(file.path)}`
      : '';
  const cliOrigin = session.gitOrigin || window.location.origin;
  const cliInstall = `curl -fsSL ${window.location.origin}/cli/install | sh`;

  const renderHeader = () => (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
      <button
        type="button"
        onClick={() => go('')}
        className="flex min-w-0 items-center gap-3 text-left"
      >
        <span
          aria-hidden="true"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary"
        >
          <FaCodeBranch className="h-4 w-4 sm:h-5 sm:w-5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-lg font-bold text-base-content sm:text-xl">
            {brand} Git
          </span>
          <span className="block text-[11px] text-base-content/45">
            Repositories, releases and hosting
          </span>
        </span>
      </button>

      <div className="flex flex-wrap items-center gap-2">
        {session.authenticated ? (
          <>
            <div className="flex min-w-0 items-center gap-2 rounded-full bg-card py-1 pl-1 pr-3 text-xs">
              {session.user?.avatar ? (
                <img
                  src={session.user.avatar}
                  alt=""
                  className="h-8 w-8 rounded-full object-cover"
                />
              ) : (
                <span className="grid h-8 w-8 place-items-center rounded-full bg-primary-soft text-[10px] font-bold text-primary">
                  {(session.user?.username ?? '?').charAt(0).toUpperCase()}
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
          </>
        ) : session.configured.discord ? (
          <button
            type="button"
            data-discord-login="/api/git/login"
            onClick={startSignIn}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-content transition-opacity hover:opacity-90"
          >
            <FaDiscord className="h-4 w-4" /> Sign in with Discord
          </button>
        ) : null}
      </div>
    </header>
  );

  const renderUserNotice = () => (
    <>
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-[20px] bg-error-soft px-4 py-3 text-sm text-error"
        >
          {error}
        </p>
      )}
      {loginError && (
        <p
          role="alert"
          className="mb-4 rounded-[20px] bg-error-soft px-4 py-3 text-sm text-error"
        >
          {loginError}
        </p>
      )}
    </>
  );

  const renderLanding = () => (
    <>
      <section className="mb-6">
        <p className="mb-2 text-xs uppercase tracking-[0.2em] text-base-content/40">
          Nyxen Git
        </p>
        <h1 className="text-3xl font-bold text-base-content sm:text-4xl">
          {session.authenticated ? 'Your repositories' : 'Public repositories'}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-base-content/55">
          {session.authenticated
            ? 'Public repositories, unlisted repositories you can access, and the private commission repos you have access to.'
            : 'Browse, view and clone public repositories. Unlisted repositories open only with a direct link. Sign in with Discord to open private commission repos and push changes.'}
        </p>
        {!session.configured.discord && (
          <p className="mt-3 max-w-2xl rounded-[16px] bg-field px-3.5 py-2.5 text-xs leading-relaxed text-base-content/50">
            Discord sign-in is not configured yet. Add{' '}
            <code>DISCORD_CLIENT_ID</code> and{' '}
            <code>DISCORD_CLIENT_SECRET</code> to the server <code>.env</code>{' '}
            to enable private repositories.
          </p>
        )}
      </section>

      {reposLoading && repos.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="h-36 animate-pulse rounded-[24px] bg-tint-strong" />
          <div className="h-36 animate-pulse rounded-[24px] bg-tint-strong" />
          <div className="h-36 animate-pulse rounded-[24px] bg-tint-strong" />
        </div>
      ) : repos.length === 0 ? (
        <div className="mx-auto w-full max-w-md rounded-[28px] bg-card p-6 text-center shadow-2xl sm:p-8">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-[20px] bg-primary-soft text-primary">
            <FaCodeBranch className="h-5 w-5" />
          </div>
          <h2 className="text-xl font-bold text-base-content">
            {session.authenticated
              ? 'No repositories yet'
              : 'No public repos yet'}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-base-content/55">
            {session.authenticated
              ? 'Add a repository in the admin console under Git repos, then reload this page.'
              : 'Sign in with Discord to see private commission repositories.'}
          </p>
          {!session.authenticated && session.configured.discord && (
            <button
              type="button"
              data-discord-login="/api/git/login"
              onClick={startSignIn}
              className="mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-content"
            >
              <FaDiscord className="h-3.5 w-3.5" /> Sign in with Discord
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {repos.map((repo) => (
            <button
              key={repo.id}
              type="button"
              onClick={() => go(`${repo.owner}/${repo.name}`)}
              className="group flex min-h-[9rem] flex-col rounded-[24px] bg-card p-5 text-left transition-colors hover:bg-panel"
            >
              <span className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[13px] bg-primary-soft text-primary">
                  {repo.visibility === 'public' ? (
                    <FaGlobe className="h-3.5 w-3.5" />
                  ) : repo.visibility === 'unlisted' ? (
                    <FaLink className="h-3.5 w-3.5" />
                  ) : (
                    <FaLock className="h-3.5 w-3.5" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] text-base-content/40">
                    {repo.owner}
                  </span>
                  <span className="block truncate text-[15px] font-semibold text-base-content">
                    {repo.name}
                  </span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    repo.visibility === 'public'
                      ? 'bg-success-soft text-success'
                      : repo.visibility === 'unlisted'
                        ? 'bg-warning-soft text-warning'
                        : 'bg-primary-soft text-primary'
                  }`}
                >
                  {repo.visibility === 'public'
                    ? 'Public'
                    : repo.visibility === 'unlisted'
                      ? 'Unlisted'
                      : 'Private'}
                </span>
              </span>
              <span className="mt-3 line-clamp-2 flex-1 text-xs leading-relaxed text-base-content/50">
                {repo.description || 'No description yet.'}
              </span>
              <span className="mt-3 flex items-center gap-2 text-[11px] text-base-content/40">
                <FaCodeBranch className="h-2.5 w-2.5" />
                {repo.defaultBranch}
                <span className="ml-auto font-semibold text-primary">
                  View repository →
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      <section className="mt-6 flex flex-wrap items-center gap-3 rounded-[24px] bg-card px-4 py-4 sm:px-5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[13px] bg-field text-base-content/55">
          <FaTerminal className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-base-content">
            Commission clients
          </p>
          <p className="mt-0.5 text-xs text-base-content/50">
            Install the <code>nyx</code> CLI to set up and run your commission
            on your own machine:
          </p>
          <code className="mt-1.5 block break-all text-[11px] text-base-content/65">
            {cliInstall}
          </code>
        </div>
        <button
          type="button"
          onClick={() => void copyText(cliInstall, 'Install command')}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/65 hover:bg-tint-strong"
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
      </section>
    </>
  );

  const renderNotFound = () => (
    <div className="mx-auto w-full max-w-md rounded-[28px] bg-card p-6 text-center shadow-2xl sm:p-8">
      <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-[20px] bg-primary-soft text-primary">
        <FaLock className="h-5 w-5" />
      </div>
      <h2 className="text-xl font-bold text-base-content">
        Repository not available
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-base-content/55">
        {repoRef} is not available or does not exist. Private repositories need
        Discord sign-in and a grant from the owner.
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {!session.authenticated && session.configured.discord && (
          <button
            type="button"
            data-discord-login="/api/git/login"
            onClick={startSignIn}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-content"
          >
            <FaDiscord className="h-3.5 w-3.5" /> Sign in with Discord
          </button>
        )}
        <button
          type="button"
          onClick={() => go('')}
          className="inline-flex h-10 items-center rounded-full bg-field px-4 text-sm text-base-content/70 hover:bg-tint-strong"
        >
          Back to repositories
        </button>
      </div>
    </div>
  );

  const renderFileViewer = (repo: GitRepoAccess) => (
    <section className="rounded-[28px] bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (blobPath) {
              go(`${repo.owner}/${repo.name}`);
              return;
            }
            setFile(null);
            setEditing(false);
            setSaveError(null);
          }}
          aria-label="Back to files"
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3 text-xs font-semibold text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content"
        >
          <FaArrowLeft className="h-3 w-3" /> Files
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-base-content">
            {file?.name}
          </p>
          <p className="truncate text-[11px] text-base-content/45">
            {file?.path}
            {file && file.size > 0 ? ` · ${formatSize(file.size)}` : ''}
            {file?.sha ? ` · ${file.sha.slice(0, 7)}` : ''}
          </p>
        </div>
        {!editing && canPreviewFile && (
          <div
            className="inline-flex h-9 items-center rounded-full bg-field p-0.5 text-xs font-semibold"
            role="group"
            aria-label="File view"
          >
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              aria-pressed={viewMode === 'preview'}
              className={`inline-flex h-8 items-center rounded-full px-3 transition-colors ${
                viewMode === 'preview'
                  ? 'bg-primary text-primary-content'
                  : 'text-base-content/60 hover:text-base-content'
              }`}
            >
              Preview
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              aria-pressed={viewMode === 'code'}
              className={`inline-flex h-8 items-center rounded-full px-3 transition-colors ${
                viewMode === 'code'
                  ? 'bg-primary text-primary-content'
                  : 'text-base-content/60 hover:text-base-content'
              }`}
            >
              Code
            </button>
          </div>
        )}
        {!editing &&
          hasWrite &&
          file !== null &&
          !file.binary &&
          !file.tooLarge &&
          file.content !== null && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content transition-opacity hover:opacity-90"
            >
              Edit file
            </button>
          )}
      </div>

      {saveError && (
        <p
          role="alert"
          className="mt-3 rounded-[16px] bg-error-soft px-3.5 py-2.5 text-xs leading-relaxed text-error"
        >
          {saveError}
        </p>
      )}

      {file && editing ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-[16px] bg-field px-3.5 py-2.5 text-xs text-base-content/50">
            <FaSave className="h-3 w-3" /> Editing {file.path} on{' '}
            {repo.defaultBranch}
          </div>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            spellCheck={false}
            aria-label={`Edit ${file.path}`}
            className="h-[min(60dvh,560px)] min-h-[320px] w-full resize-y rounded-[20px] border-0 bg-panel p-4 font-mono text-xs leading-relaxed text-base-content focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <input
            value={commitMessage}
            onChange={(event) => setCommitMessage(event.target.value)}
            placeholder="Commit message"
            maxLength={200}
            aria-label="Commit message"
            className="h-11 w-full rounded-[14px] border-0 bg-field px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void saveFile()}
              disabled={saving}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content transition-opacity disabled:opacity-50"
            >
              <FaSave className="h-3.5 w-3.5" />
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setDraft(file.content ?? '');
                setSaveError(null);
              }}
              disabled={saving}
              className="inline-flex h-10 items-center rounded-full bg-field px-4 text-sm text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : file ? (
        file.binary ? (
          isImagePath(file.path) ? (
            <img
              src={rawUrl}
              alt={file.name}
              className="mt-4 max-h-[min(68dvh,640px)] w-full rounded-[20px] bg-panel object-contain p-4"
            />
          ) : (
            <p className="mt-4 rounded-[16px] bg-field px-3.5 py-3 text-xs text-base-content/50">
              This file is binary and cannot be shown here.
            </p>
          )
        ) : file.tooLarge || file.content === null ? (
          <p className="mt-4 rounded-[16px] bg-field px-3.5 py-3 text-xs text-base-content/50">
            This file is too large to preview. Use the raw link from the clone
            panel or clone the repository.
          </p>
        ) : viewMode === 'preview' && filePreviewKind ? (
          filePreviewKind === 'markdown' ? (
            <div className="mt-4">
              <GitMarkdownPreview
                content={file.content}
                resolveUrl={(url) =>
                  resolveRepoPreviewUrl(repo.id, file.path, url)
                }
                resolveLinkUrl={(url) =>
                  resolveRepoLinkUrl(repo.owner, repo.name, file.path, url)
                }
              />
            </div>
          ) : filePreviewKind === 'svg' ? (
            <img
              src={rawUrl}
              alt={`Preview of ${file.name}`}
              className="mt-4 max-h-[min(68dvh,640px)] w-full rounded-[20px] bg-panel object-contain p-4"
            />
          ) : (
            <iframe
              title={`Preview of ${file.name}`}
              sandbox=""
              srcDoc={file.content}
              className="mt-4 h-[min(68dvh,640px)] min-h-[320px] w-full rounded-[20px] border-0 bg-panel"
            />
          )
        ) : (
          <pre
            className="git-code mt-4 max-h-[min(68dvh,640px)] overflow-auto rounded-[20px] bg-panel text-xs text-base-content/90"
            data-language={languageForPath(file.path) || 'plain text'}
          >
            <code>
              {highlightLines(file.content, languageForPath(file.path)).map(
                (tokens, index) => (
                  <span key={index} className="git-code-line">
                    <span className="git-code-lineno" aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className="git-code-linecontent">
                      {tokens.length > 0 ? tokens : '\u200b'}
                    </span>
                  </span>
                ),
              )}
            </code>
          </pre>
        )
      ) : null}
    </section>
  );

  const renderCodeTab = (repo: GitRepoAccess) => (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-4">
        {fileLoading ? (
          <section className="rounded-[28px] bg-card p-4 sm:p-5">
            <div className="space-y-3">
              <div className="h-6 w-1/2 animate-pulse rounded-full bg-tint" />
              <div className="h-64 animate-pulse rounded-[20px] bg-tint" />
            </div>
          </section>
        ) : file ? (
          renderFileViewer(repo)
        ) : (
          <>
            <section className="rounded-[28px] bg-card p-4 sm:p-5">
              {treeError && (
                <p
                  role="alert"
                  className="mb-3 rounded-[16px] bg-error-soft px-3.5 py-2.5 text-xs leading-relaxed text-error"
                >
                  {treeError}
                </p>
              )}
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-xs font-semibold text-base-content/70">
                  <FaCodeBranch className="h-3 w-3" /> {repo.defaultBranch}
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => void loadTree(repo.id, '')}
                    className="rounded-full px-2.5 py-1.5 font-medium text-primary hover:bg-primary-soft"
                  >
                    {repo.name}
                  </button>
                  {crumbs.map((segment, index) => {
                    const target = crumbs.slice(0, index + 1).join('/');
                    return (
                      <span key={target} className="flex items-center gap-1">
                        <span className="text-base-content/30">/</span>
                        <button
                          type="button"
                          onClick={() => void loadTree(repo.id, target)}
                          className="rounded-full px-2.5 py-1.5 font-medium text-base-content/65 hover:bg-tint hover:text-base-content"
                        >
                          {segment}
                        </button>
                      </span>
                    );
                  })}
                </div>
                {hasWrite && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void createEntryIn(treePath, 'file')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/65 hover:bg-tint-strong hover:text-base-content"
                    >
                      <FaPlus className="h-2.5 w-2.5" /> New file
                    </button>
                    <button
                      type="button"
                      onClick={() => void createEntryIn(treePath, 'dir')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/65 hover:bg-tint-strong hover:text-base-content"
                    >
                      <FaFolder className="h-2.5 w-2.5" /> New folder
                    </button>
                  </div>
                )}
              </div>

              {treeLoading ? (
                <div className="space-y-2">
                  <div className="h-10 animate-pulse rounded-[14px] bg-tint" />
                  <div className="h-10 animate-pulse rounded-[14px] bg-tint" />
                  <div className="h-10 animate-pulse rounded-[14px] bg-tint" />
                </div>
              ) : entries.length === 0 ? (
                <p className="rounded-[16px] bg-field px-3.5 py-4 text-center text-xs text-base-content/45">
                  This folder is empty.
                </p>
              ) : (
                <div className="divide-y divide-line rounded-[18px] bg-field/60">
                  {entries.map((entry) =>
                    entry.type === 'dir' ? (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => void loadTree(repo.id, entry.path)}
                        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[18px] last:rounded-b-[18px] hover:bg-tint"
                      >
                        <FaFolder className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1 truncate text-sm text-base-content/80">
                          {entry.name}
                        </span>
                      </button>
                    ) : (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() =>
                          go(
                            `${repo.owner}/${repo.name}/blob/${entry.path
                              .split('/')
                              .map(encodeURIComponent)
                              .join('/')}`,
                          )
                        }
                        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[18px] last:rounded-b-[18px] hover:bg-tint"
                      >
                        <FaFile className="h-3.5 w-3.5 shrink-0 text-base-content/35" />
                        <span className="min-w-0 flex-1 truncate text-sm text-base-content/80">
                          {entry.name}
                        </span>
                        <span className="shrink-0 text-[11px] text-base-content/35">
                          {formatSize(entry.size)}
                        </span>
                      </button>
                    ),
                  )}
                </div>
              )}
            </section>

            {readme && (
              <section className="rounded-[28px] bg-card p-4 sm:p-5">
                <p className="flex items-center gap-2 text-sm font-semibold text-base-content">
                  <FaBookOpen className="h-3.5 w-3.5 text-primary" />
                  {readme.path}
                </p>
                <div className="mt-3">
                  <GitMarkdownPreview
                    content={readme.content}
                    resolveUrl={(url) =>
                      resolveRepoPreviewUrl(repo.id, readme.path, url)
                    }
                    resolveLinkUrl={(url) =>
                      resolveRepoLinkUrl(repo.owner, repo.name, readme.path, url)
                    }
                  />
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <aside className="min-w-0 space-y-4">
        <section className="rounded-[28px] bg-card p-4">
          <h3 className="text-sm font-semibold text-base-content">About</h3>
          <p className="mt-1.5 text-xs leading-relaxed text-base-content/55">
            {repo.description || 'No description provided.'}
          </p>
          <dl className="mt-3 space-y-2 text-[11px] text-base-content/50">
            <div className="flex items-center gap-2">
              {repo.visibility === 'public' ? (
                <FaGlobe className="h-3 w-3 text-success" />
              ) : repo.visibility === 'unlisted' ? (
                <FaLink className="h-3 w-3 text-warning" />
              ) : (
                <FaLock className="h-3 w-3 text-primary" />
              )}
              <span>
                {repo.visibility === 'public'
                  ? 'Public on the git subdomain'
                  : repo.visibility === 'unlisted'
                    ? 'Unlisted repository (link only)'
                    : 'Private commission repository'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <FaCodeBranch className="h-3 w-3" />
              <span>Default branch {repo.defaultBranch}</span>
            </div>
            <div className="flex items-center gap-2">
              <FaKey className="h-3 w-3" />
              <span>{hasWrite ? 'Read and write access' : 'Read only'}</span>
            </div>
          </dl>

          <div className="mt-4 border-t border-line pt-3">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
              Clone
            </p>
            <code className="block break-all rounded-[14px] bg-field px-3 py-2.5 text-[11px] leading-relaxed text-base-content/70">
              git clone {repo.cloneUrl}
            </code>
            <button
              type="button"
              onClick={() =>
                void copyText(`git clone ${repo.cloneUrl}`, 'Clone command')
              }
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/65 transition-colors hover:bg-tint-strong hover:text-base-content"
            >
              {copied === 'Clone command' ? (
                <>
                  <FaCheck className="h-3 w-3 text-success" /> Copied
                </>
              ) : (
                <>
                  <FaCopy className="h-3 w-3" /> Copy clone command
                </>
              )}
            </button>
            <p className="mt-2 text-[11px] leading-relaxed text-base-content/40">
              {repo.visibility === 'public'
                ? 'Public clone needs no token. Pushing needs a CLI token or commission key.'
                : repo.visibility === 'unlisted'
                  ? 'Anyone with the link can clone without a token. Pushing needs a CLI token or commission key.'
                  : 'Use any username and your CLI token (or commission key) as the password.'}
            </p>
          </div>

          {repo.visibility === 'private' && (
            <button
              type="button"
              onClick={() => go(`${repo.owner}/${repo.name}/hosting`)}
              className="mt-4 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-primary-soft px-3 text-xs font-semibold text-primary hover:opacity-90"
            >
              <FaTerminal className="h-3 w-3" /> Hosting, domains &amp; CLI
            </button>
          )}
        </section>

        {session.authenticated ? (
          <section className="rounded-[28px] bg-card p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-base-content">
              <FaKey className="h-3 w-3 text-primary" /> CLI token
            </h3>
            {newToken ? (
              <div className="mt-2">
                <p className="text-[11px] leading-relaxed text-warning">
                  Copy this token now. It is shown once and cannot be recovered
                  later.
                </p>
                <code className="mt-2 block break-all rounded-[12px] bg-row px-3 py-2 text-[11px] text-base-content">
                  {newToken}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(newToken, 'CLI token')}
                  className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/70 hover:bg-tint-strong"
                >
                  {copied === 'CLI token' ? (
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
            ) : session.token.configured ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-base-content/50">
                Active token{' '}
                <code className="text-base-content/70">
                  {session.token.hint}
                </code>
                . Use it as the password when git asks.
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] leading-relaxed text-base-content/50">
                Create a token to clone and push with git. Your token is never
                shared with other clients.
              </p>
            )}
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void createToken()}
                disabled={tokenBusy}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-content transition-opacity disabled:opacity-50"
              >
                <FaKey className="h-3 w-3" />
                {session.token.configured ? 'Rotate token' : 'Create token'}
              </button>
              {session.token.configured && (
                <button
                  type="button"
                  onClick={() => void revokeToken()}
                  disabled={tokenBusy}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-error/80 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-50"
                >
                  <FaTrash className="h-3 w-3" /> Revoke
                </button>
              )}
            </div>
          </section>
        ) : (
          <section className="rounded-[28px] bg-card p-4 text-[11px] leading-relaxed text-base-content/50">
            Sign in with Discord to create a CLI token, edit files or manage
            hosting.
          </section>
        )}
      </aside>
    </div>
  );

  const renderReleasesTab = (repo: GitRepoAccess) => (
    <div className="space-y-4">
      {releasesLoading ? (
        <div className="space-y-3">
          <div className="h-28 animate-pulse rounded-[24px] bg-tint-strong" />
          <div className="h-28 animate-pulse rounded-[24px] bg-tint-strong" />
        </div>
      ) : releasesError ? (
        <p
          role="alert"
          className="rounded-[20px] bg-error-soft px-4 py-3 text-sm text-error"
        >
          {releasesError}
        </p>
      ) : releases.length === 0 ? (
        <section className="rounded-[28px] bg-card p-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-[18px] bg-primary-soft text-primary">
            <FaTag className="h-4 w-4" />
          </div>
          <h2 className="text-lg font-semibold text-base-content">
            No releases yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-base-content/50">
            Releases published on GitHub for {repo.owner}/{repo.name} appear
            here with their notes and download links.
          </p>
        </section>
      ) : (
        releases.map((release) => (
          <section
            key={release.id}
            className="rounded-[28px] bg-card p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-base-content">
                  <FaTag className="h-3.5 w-3.5 text-primary" />
                  <span className="truncate">
                    {release.name || release.tag}
                  </span>
                  {release.prerelease && (
                    <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-semibold text-warning">
                      Pre-release
                    </span>
                  )}
                  {release.draft && (
                    <span className="rounded-full bg-field px-2 py-0.5 text-[10px] font-semibold text-base-content/50">
                      Draft
                    </span>
                  )}
                </h2>
                <p className="mt-1 text-[11px] text-base-content/45">
                  <code>{release.tag}</code>
                  {release.publishedAt
                    ? ` · ${formatDate(release.publishedAt)}`
                    : ''}
                  {release.author ? ` · ${release.author}` : ''}
                </p>
              </div>
              {release.htmlUrl && (
                <a
                  href={release.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-field px-3 text-[11px] text-base-content/60 hover:bg-tint-strong hover:text-base-content"
                >
                  <FaExternalLinkAlt className="h-2.5 w-2.5" /> GitHub
                </a>
              )}
            </div>
            {release.body && (
              <div className="mt-3 border-t border-line pt-3">
                <GitMarkdownPreview
                  content={release.body}
                  resolveUrl={(url) => url}
                />
              </div>
            )}
          </section>
        ))
      )}
    </div>
  );

  return (
    <div className="relative min-h-dvh text-base-content">
      <SiteBackground />
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-12 pt-6 sm:px-6 lg:px-10 lg:pt-10">
        {renderHeader()}
        {renderUserNotice()}

        {!repoRef ? (
          renderLanding()
        ) : !selectedRepo ? (
          reposLoading ||
          !reposLoaded ||
          lookup.key !== lookupKey ||
          lookup.loading ? (
            <div className="space-y-4">
              <div className="h-28 animate-pulse rounded-[28px] bg-tint-strong" />
              <div className="h-72 animate-pulse rounded-[28px] bg-tint-strong" />
            </div>
          ) : (
            renderNotFound()
          )
        ) : (
          <>
            <section className="mb-4 rounded-[28px] bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-start gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[16px] bg-primary-soft text-primary">
                  {selectedRepo.visibility === 'public' ? (
                    <FaGlobe className="h-4 w-4" />
                  ) : selectedRepo.visibility === 'unlisted' ? (
                    <FaLink className="h-4 w-4" />
                  ) : (
                    <FaLock className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-base-content/40">
                    {selectedRepo.owner}
                  </p>
                  <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold text-base-content sm:text-2xl">
                    <span className="truncate">{selectedRepo.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        selectedRepo.visibility === 'public'
                          ? 'bg-success-soft text-success'
                          : selectedRepo.visibility === 'unlisted'
                            ? 'bg-warning-soft text-warning'
                            : 'bg-primary-soft text-primary'
                      }`}
                    >
                      {selectedRepo.visibility === 'public'
                        ? 'Public'
                        : selectedRepo.visibility === 'unlisted'
                          ? 'Unlisted'
                          : 'Private'}
                    </span>
                  </h1>
                  {selectedRepo.description && (
                    <p className="mt-1 text-xs leading-relaxed text-base-content/50">
                      {selectedRepo.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void loadRepos();
                    if (tab === 'code')
                      void loadTree(selectedRepo.id, treePath);
                    if (tab === 'releases') {
                      releasesFor.current = null;
                      setReleases([]);
                    }
                  }}
                  aria-label="Refresh repository"
                  title="Refresh repository"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-field text-base-content/60 transition-colors hover:bg-tint-strong hover:text-base-content"
                >
                  <FaSyncAlt
                    className={`h-3.5 w-3.5 ${
                      treeLoading || reposLoading ? 'animate-spin' : ''
                    }`}
                  />
                </button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                {(
                  [
                    {
                      id: 'code',
                      label: 'Code',
                      icon: <FaCodeBranch className="h-3 w-3" />,
                    },
                    {
                      id: 'releases',
                      label: 'Releases',
                      icon: <FaTag className="h-3 w-3" />,
                    },
                    {
                      id: 'hosting',
                      label: 'Hosting',
                      icon: <FaTerminal className="h-3 w-3" />,
                    },
                  ] as const
                )
                  .filter(
                    (item) =>
                      item.id !== 'hosting' ||
                      selectedRepo.visibility === 'private',
                  )
                  .map((item) => {
                  const active = tab === item.id;
                  const suffix = item.id === 'code' ? '' : `/${item.id}`;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        go(
                          `${selectedRepo.owner}/${selectedRepo.name}${suffix}`,
                        )
                      }
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-primary-soft text-primary'
                          : 'text-base-content/55 hover:bg-tint hover:text-base-content'
                      }`}
                    >
                      {item.icon}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {tab === 'code' && renderCodeTab(selectedRepo)}
            {tab === 'releases' && renderReleasesTab(selectedRepo)}
            {tab === 'hosting' && (
              <HostingPanel
                repo={selectedRepo}
                session={session}
                onNotify={showToast}
              />
            )}
          </>
        )}

        <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 text-[11px] text-base-content/35">
          <span>
            {brand} Git · {cliOrigin.replace(/^https?:\/\//, '')}
          </span>
          <span>
            Public repos are open to everyone. Unlisted repos open only with the
            link. Private repos need Discord access.
          </span>
        </footer>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-[100] max-w-[calc(100vw-2rem)] -translate-x-1/2 truncate rounded-full bg-card px-4 py-2.5 text-sm text-base-content shadow-2xl ring-1 ring-line"
        >
          {toast}
        </div>
      )}
    </div>
  );
};

export { rawFileUrl };
export type { GitHostingResponse };
export default GitPage;
