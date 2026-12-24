import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FaArrowLeft,
  FaCheck,
  FaCodeBranch,
  FaCopy,
  FaDiscord,
  FaFile,
  FaFolder,
  FaGlobe,
  FaKey,
  FaLock,
  FaSave,
  FaSignOutAlt,
  FaSyncAlt,
  FaTrash,
} from 'react-icons/fa';
import type {
  GitFileResponse,
  GitRepoAccess,
  GitReposResponse,
  GitSessionResponse,
  GitTreeEntry,
  GitTreeResponse,
} from '../../interfaces/git';
import { ApiError, PrimaryButton, api, message } from '../admin-page/ui';
import { highlightLines } from './code-highlight';
import GitMarkdownPreview from './markdown-preview';
import SiteBackground from '../site-background';
import {
  copyWithNotice,
  notifyContextMenu,
  registerContextMenuExtras,
  type ContextMenuExtra,
} from '../../utils/contextMenu';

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

const parentRepoPath = (value: string): string => {
  const index = value.lastIndexOf('/');
  return index < 0 ? '' : value.slice(0, index);
};

const joinRepoPath = (folder: string, name: string): string =>
  folder ? `${folder}/${name}` : name;

const isValidEntryName = (name: string): boolean =>
  Boolean(name) &&
  name !== '.' &&
  name !== '..' &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes('\0');

const GitPage = () => {
  const brand = brandName();
  const [session, setSession] = useState<GitSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [repos, setRepos] = useState<GitRepoAccess[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);

  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<GitTreeEntry[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);

  const [file, setFile] = useState<GitFileResponse | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('code');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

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
      setSelectedRepoId(null);
      setEntries([]);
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
    try {
      const data = await api<GitReposResponse>('/api/git/repos');
      setRepos(data.repos);
      setSelectedRepoId((current) =>
        current && data.repos.some((repo) => repo.id === current)
          ? current
          : (data.repos[0]?.id ?? null),
      );
      setError(null);
    } catch (err) {
      if (!handleAuthError(err)) setError(message(err));
    } finally {
      setReposLoading(false);
    }
  }, [handleAuthError]);

  const sessionReady = session !== null;
  useEffect(() => {
    if (!sessionReady) return;
    void loadRepos();
  }, [sessionReady, session?.authenticated, loadRepos]);

  const selectedRepo = useMemo(
    () => repos.find((repo) => repo.id === selectedRepoId) ?? null,
    [repos, selectedRepoId],
  );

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
        setPath(data.path);
      } catch (err) {
        if (!handleAuthError(err)) setTreeError(message(err));
      } finally {
        setTreeLoading(false);
      }
    },
    [handleAuthError],
  );

  useEffect(() => {
    if (!sessionReady || !selectedRepoId) return;
    void loadTree(selectedRepoId, '');
  }, [sessionReady, selectedRepoId, loadTree]);

  const openRepo = useCallback(
    (repoId: string) => {
      if (repoId === selectedRepoId) {
        void loadTree(repoId, '');
        return;
      }
      setSelectedRepoId(repoId);
      setPath('');
      setEntries([]);
      setFile(null);
      setViewMode('code');
      setEditing(false);
    },
    [selectedRepoId, loadTree],
  );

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
        notifyContextMenu('Enter a name without slashes.', 'error');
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
        await loadTree(selectedRepo.id, path);
        notifyContextMenu(type === 'dir' ? 'Folder created' : 'File created');
      } catch (err) {
        if (!handleAuthError(err)) {
          notifyContextMenu(message(err), 'error');
        }
      }
    },
    [selectedRepo, path, loadTree, handleAuthError],
  );

  const renameEntryTo = useCallback(
    async (entryPath: string, type: 'file' | 'dir') => {
      if (!selectedRepo) return;
      const label = type === 'dir' ? 'folder' : 'file';
      const currentName = entryPath.split('/').pop() ?? entryPath;
      const value = window.prompt(`Rename ${label}`, currentName);
      if (value === null) return;
      const name = value.trim();
      if (name === currentName) return;
      if (!isValidEntryName(name)) {
        notifyContextMenu('Enter a name without slashes.', 'error');
        return;
      }
      const newPath = joinRepoPath(parentRepoPath(entryPath), name);
      try {
        await api(
          `/api/git/repos/${encodeURIComponent(selectedRepo.id)}/rename`,
          {
            method: 'POST',
            body: JSON.stringify({
              path: entryPath,
              newPath,
              branch: selectedRepo.defaultBranch,
            }),
          },
        );
        if (file?.path === entryPath) {
          await loadFile(selectedRepo.id, newPath);
        } else {
          await loadTree(selectedRepo.id, path);
        }
        notifyContextMenu(type === 'dir' ? 'Folder renamed' : 'File renamed');
      } catch (err) {
        if (!handleAuthError(err)) {
          notifyContextMenu(message(err), 'error');
        }
      }
    },
    [selectedRepo, file, path, loadFile, loadTree, handleAuthError],
  );

  const deleteEntryAt = useCallback(
    async (entryPath: string, type: 'file' | 'dir') => {
      if (!selectedRepo) return;
      const label = type === 'dir' ? 'folder' : 'file';
      if (
        !window.confirm(
          `Delete ${label} "${entryPath}"? This saves a commit that removes it from ${selectedRepo.defaultBranch}.`,
        )
      ) {
        return;
      }
      try {
        await api(
          `/api/git/repos/${encodeURIComponent(selectedRepo.id)}/entry?path=${encodeURIComponent(entryPath)}&branch=${encodeURIComponent(selectedRepo.defaultBranch)}`,
          { method: 'DELETE' },
        );
        await loadTree(selectedRepo.id, path);
        notifyContextMenu(type === 'dir' ? 'Folder deleted' : 'File deleted');
      } catch (err) {
        if (!handleAuthError(err)) {
          notifyContextMenu(message(err), 'error');
        }
      }
    },
    [selectedRepo, path, loadTree, handleAuthError],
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
    setSelectedRepoId(null);
    setEntries([]);
    setFile(null);
  };

  const hasWrite = selectedRepo?.scope === 'write';

  useEffect(() => {
    return registerContextMenuExtras((target) => {
      const repoElement = target.closest<HTMLElement>('[data-context-repo]');
      if (repoElement) {
        const repo = repos.find(
          (entry) => entry.id === repoElement.dataset.contextRepo,
        );
        if (repo) {
          return [
            {
              key: 'git-repo-open',
              label: 'Open repository',
              icon: 'folderOpen',
              action: () => openRepo(repo.id),
            },
            {
              key: 'git-repo-clone-command',
              label: 'Copy clone command',
              icon: 'terminal',
              action: () =>
                void copyWithNotice(
                  `git clone ${repo.cloneUrl}`,
                  'Clone command copied',
                ),
            },
            {
              key: 'git-repo-clone-url',
              label: 'Copy clone URL',
              icon: 'link',
              action: () =>
                void copyWithNotice(repo.cloneUrl, 'Clone URL copied'),
            },
            {
              key: 'git-repo-name',
              label: 'Copy repository name',
              icon: 'copy',
              action: () =>
                void copyWithNotice(
                  `${repo.owner}/${repo.name}`,
                  'Repository name copied',
                ),
            },
          ];
        }
      }

      if (!selectedRepo) return null;

      const cloneElement = target.closest<HTMLElement>('[data-context-clone]');
      if (cloneElement) {
        return [
          {
            key: 'git-clone-command',
            label: 'Copy clone command',
            icon: 'terminal',
            action: () =>
              void copyWithNotice(
                `git clone ${selectedRepo.cloneUrl}`,
                'Clone command copied',
              ),
          },
          {
            key: 'git-clone-url',
            label: 'Copy clone URL',
            icon: 'link',
            action: () =>
              void copyWithNotice(selectedRepo.cloneUrl, 'Clone URL copied'),
          },
        ];
      }

      const entryElement = target.closest<HTMLElement>('[data-context-entry]');
      if (entryElement) {
        const entry = entries.find(
          (item) => item.path === entryElement.dataset.contextEntry,
        );
        if (!entry) return null;
        if (entry.type === 'dir') {
          const items: ContextMenuExtra[] = [
            {
              key: 'git-folder-open',
              label: 'Open folder',
              icon: 'folderOpen',
              action: () => void loadTree(selectedRepo.id, entry.path),
            },
          ];
          if (hasWrite) {
            items.push(
              {
                key: 'git-folder-create-file',
                label: 'New file here',
                icon: 'plus',
                action: () => void createEntryIn(entry.path, 'file'),
              },
              {
                key: 'git-folder-create-folder',
                label: 'New folder here',
                icon: 'folder',
                action: () => void createEntryIn(entry.path, 'dir'),
              },
              {
                key: 'git-folder-rename',
                label: 'Rename folder',
                icon: 'edit',
                action: () => void renameEntryTo(entry.path, 'dir'),
              },
              {
                key: 'git-folder-delete',
                label: 'Delete folder',
                icon: 'trash',
                danger: true,
                action: () => void deleteEntryAt(entry.path, 'dir'),
              },
            );
          }
          items.push({
            key: 'git-folder-path',
            label: 'Copy folder path',
            icon: 'copy',
            divider: hasWrite,
            action: () => void copyWithNotice(entry.path, 'Folder path copied'),
          });
          return items;
        }
        const items: ContextMenuExtra[] = [
          {
            key: 'git-entry-open',
            label: 'Open file',
            icon: 'file',
            action: () => void loadFile(selectedRepo.id, entry.path),
          },
        ];
        if (hasWrite) {
          items.push(
            {
              key: 'git-entry-edit',
              label: 'Edit file',
              icon: 'edit',
              action: () => void loadFile(selectedRepo.id, entry.path, true),
            },
            {
              key: 'git-entry-rename',
              label: 'Rename file',
              icon: 'edit',
              action: () => void renameEntryTo(entry.path, 'file'),
            },
            {
              key: 'git-entry-delete',
              label: 'Delete file',
              icon: 'trash',
              danger: true,
              action: () => void deleteEntryAt(entry.path, 'file'),
            },
          );
        }
        const rawLink = rawFileUrl(selectedRepo.id, entry.path);
        items.push(
          {
            key: 'git-entry-copy-path',
            label: 'Copy file path',
            icon: 'copy',
            divider: hasWrite,
            action: () => void copyWithNotice(entry.path, 'File path copied'),
          },
          {
            key: 'git-entry-copy-raw',
            label: 'Copy raw file link',
            icon: 'link',
            action: () => void copyWithNotice(rawLink, 'Raw file link copied'),
          },
        );
        return items;
      }

      const fileElement = target.closest<HTMLElement>(
        '[data-context-file-view]',
      );
      if (fileElement && file) {
        const items: ContextMenuExtra[] = [];
        const editable =
          hasWrite && !file.binary && !file.tooLarge && file.content !== null;
        if (editing) {
          items.push(
            {
              key: 'git-file-save',
              label: 'Save changes',
              icon: 'save',
              disabled: saving,
              action: () => void saveFile(),
            },
            {
              key: 'git-file-cancel',
              label: 'Cancel editing',
              icon: 'cancel',
              disabled: saving,
              action: () => {
                setEditing(false);
                setDraft(file.content ?? '');
                setSaveError(null);
              },
            },
          );
        } else if (editable) {
          items.push({
            key: 'git-file-edit',
            label: 'Edit file',
            icon: 'edit',
            action: () => setEditing(true),
          });
        }
        if (
          !file.binary &&
          !file.tooLarge &&
          (editing || file.content !== null)
        ) {
          items.push({
            key: 'git-file-copy-content',
            label: 'Copy file contents',
            icon: 'clipboard',
            action: () =>
              void copyWithNotice(
                editing ? draft : (file.content ?? ''),
                'File contents copied',
              ),
          });
        }
        if (hasWrite) {
          items.push(
            {
              key: 'git-file-rename',
              label: 'Rename file',
              icon: 'edit',
              disabled: saving,
              action: () => void renameEntryTo(file.path, 'file'),
            },
            {
              key: 'git-file-delete',
              label: 'Delete file',
              icon: 'trash',
              danger: true,
              disabled: saving,
              action: () => void deleteEntryAt(file.path, 'file'),
            },
          );
        }
        const rawLink = rawFileUrl(selectedRepo.id, file.path);
        items.push(
          {
            key: 'git-file-copy-path',
            label: 'Copy file path',
            icon: 'copy',
            divider: hasWrite,
            action: () => void copyWithNotice(file.path, 'File path copied'),
          },
          {
            key: 'git-file-copy-raw',
            label: 'Copy raw file link',
            icon: 'link',
            action: () => void copyWithNotice(rawLink, 'Raw file link copied'),
          },
          {
            key: 'git-file-open-raw',
            label: 'Open raw file',
            icon: 'external',
            action: () => window.open(rawLink, '_blank', 'noopener,noreferrer'),
          },
        );
        return items;
      }

      const treeElement = target.closest<HTMLElement>('[data-context-tree]');
      if (treeElement && hasWrite) {
        const folder = treeElement.dataset.contextTree ?? '';
        return [
          {
            key: 'git-tree-create-file',
            label: 'New file',
            icon: 'plus',
            action: () => void createEntryIn(folder, 'file'),
          },
          {
            key: 'git-tree-create-folder',
            label: 'New folder',
            icon: 'folder',
            action: () => void createEntryIn(folder, 'dir'),
          },
        ];
      }

      return null;
    });
  }, [
    repos,
    entries,
    selectedRepo,
    hasWrite,
    file,
    editing,
    draft,
    saving,
    loadTree,
    loadFile,
    openRepo,
    saveFile,
    createEntryIn,
    renameEntryTo,
    deleteEntryAt,
  ]);

  const crumbs = path ? path.split('/') : [];
  const filePreviewKind = file ? previewKindForPath(file.path) : null;
  const canPreviewFile =
    Boolean(filePreviewKind) &&
    file !== null &&
    !file.binary &&
    !file.tooLarge &&
    file.content !== null;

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
          <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
            <div className="h-72 animate-pulse rounded-[28px] bg-tint-strong" />
            <div className="h-96 animate-pulse rounded-[28px] bg-tint-strong" />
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

  const rawUrl =
    selectedRepo && file
      ? `/api/git/repos/${encodeURIComponent(
          selectedRepo.id,
        )}/raw?path=${encodeURIComponent(file.path)}`
      : '';

  return (
    <div className="relative min-h-dvh text-base-content">
      <SiteBackground />
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-10 pt-6 sm:px-6 lg:px-10 lg:pt-10">
        <header className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="mb-2 text-xs uppercase tracking-[0.2em] text-base-content/40">
              Commission repos
            </p>
            <h1 className="flex items-center gap-3 text-2xl font-bold text-base-content sm:text-3xl">
              <span
                aria-hidden="true"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary"
              >
                <FaCodeBranch className="h-4 w-4 sm:h-5 sm:w-5" />
              </span>
              <span className="truncate">{brand} Git</span>
            </h1>
            <p className="mt-2 max-w-xl text-sm text-base-content/50">
              Browse and clone public repositories, or sign in with Discord to
              open private commission repos and push with your own client token.
            </p>
          </div>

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
                    {session.user?.role === 'owner'
                      ? 'Owner'
                      : session.user?.label}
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
              <PrimaryButton
                className="h-10"
                onClick={() => {
                  window.location.href = '/api/git/login';
                }}
              >
                <FaDiscord className="h-4 w-4" /> Sign in with Discord
              </PrimaryButton>
            ) : null}
          </div>
        </header>

        {error && (
          <p
            role="alert"
            className="mb-4 rounded-[20px] bg-error-soft px-4 py-3 text-sm text-error"
          >
            {error}
          </p>
        )}

        {!session.authenticated && (
          <div className="mb-4 rounded-[20px] bg-card p-4 text-xs leading-relaxed text-base-content/55">
            <p className="text-sm text-base-content/70">
              Public repositories are open to everyone. Browse or clone them
              without signing in.
            </p>
            <p className="mt-1">
              Sign in with Discord to open private commission repos or push
              changes.
            </p>
            {!session.configured.discord && (
              <p className="mt-2 rounded-[14px] bg-field px-3 py-2 text-base-content/50">
                Discord sign-in is not configured yet. Add{' '}
                <code>DISCORD_CLIENT_ID</code> and{' '}
                <code>DISCORD_CLIENT_SECRET</code> to the server{' '}
                <code>.env</code>, plus the redirect URI{' '}
                <code>/api/git/callback</code> on the Discord application, then
                restart the service.
              </p>
            )}
            {loginError && (
              <p
                role="alert"
                className="mt-3 rounded-[16px] bg-error-soft px-3.5 py-2.5 text-error"
              >
                {loginError}
              </p>
            )}
          </div>
        )}

        {reposLoading && repos.length === 0 ? (
          <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
            <div className="h-72 animate-pulse rounded-[28px] bg-tint-strong" />
            <div className="h-96 animate-pulse rounded-[28px] bg-tint-strong" />
          </div>
        ) : repos.length === 0 ? (
          <div className="mx-auto w-full max-w-md rounded-[28px] bg-card p-6 text-center shadow-2xl sm:p-8">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-[20px] bg-primary-soft text-primary">
              <FaCodeBranch className="h-5 w-5" />
            </div>
            <h2 className="text-xl font-bold text-base-content">
              {session.authenticated
                ? 'No commission repos yet'
                : 'No public repos yet'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-base-content/55">
              {session.authenticated
                ? session.user?.role === 'owner'
                  ? 'Add a repository in the admin console under Git repos, then come back here.'
                  : 'Ask the owner to add your Discord ID to a repository in the admin console, then sign in again.'
                : 'Sign in with Discord to see private commission repositories.'}
            </p>
            {session.authenticated ? (
              <button
                type="button"
                onClick={() => void signOut()}
                className="btn btn-outline btn-sm mt-5 h-10 gap-2 rounded-full px-4"
              >
                <FaSignOutAlt className="h-3 w-3" /> Sign out
              </button>
            ) : session.configured.discord ? (
              <PrimaryButton
                className="mt-5"
                onClick={() => {
                  window.location.href = '/api/git/login';
                }}
              >
                <FaDiscord className="h-3 w-3" /> Sign in with Discord
              </PrimaryButton>
            ) : null}
          </div>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
            <aside className="rounded-[28px] bg-card p-4">
              <div className="mb-3 flex items-center justify-between px-1">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-base-content/40">
                  {session.authenticated
                    ? 'Your repositories'
                    : 'Public repositories'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void loadRepos();
                    if (selectedRepoId) void loadTree(selectedRepoId, path);
                  }}
                  aria-label="Refresh repositories"
                  title="Refresh repositories"
                  className="grid h-8 w-8 place-items-center rounded-full bg-field text-base-content/60 transition-colors hover:bg-tint-strong hover:text-base-content"
                >
                  <FaSyncAlt
                    className={`h-3 w-3 ${reposLoading ? 'animate-spin' : ''}`}
                  />
                </button>
              </div>
              <div className="space-y-1">
                {repos.map((repo) => {
                  const active = repo.id === selectedRepoId;
                  return (
                    <button
                      key={repo.id}
                      type="button"
                      data-context-repo={repo.id}
                      onClick={() => openRepo(repo.id)}
                      className={`context-no-select flex w-full items-center gap-2.5 rounded-[18px] px-3 py-3 text-left transition-colors ${
                        active ? 'bg-primary-soft' : 'hover:bg-tint'
                      }`}
                    >
                      <span
                        className={`grid h-9 w-9 shrink-0 place-items-center rounded-[13px] ${
                          active
                            ? 'bg-primary text-primary-content'
                            : 'bg-field text-base-content/50'
                        }`}
                      >
                        {repo.visibility === 'public' ? (
                          <FaGlobe className="h-3.5 w-3.5" />
                        ) : (
                          <FaLock className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-base-content">
                          {repo.name}
                        </span>
                        <span className="block truncate text-[11px] text-base-content/45">
                          {repo.owner}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          repo.scope === 'write'
                            ? 'bg-success-soft text-success'
                            : 'bg-primary-soft text-primary'
                        }`}
                      >
                        {repo.scope === 'write' ? 'Write' : 'Read'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedRepo && (
                <div className="mt-4 border-t border-line pt-4">
                  <p className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-base-content/40">
                    Clone with git
                  </p>
                  <div
                    data-context-clone={selectedRepo.id}
                    className="context-no-select rounded-[18px] bg-field p-3"
                  >
                    <code className="block break-all text-[11px] leading-relaxed text-base-content/70">
                      git clone {selectedRepo.cloneUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          `git clone ${selectedRepo.cloneUrl}`,
                          'Clone command',
                        )
                      }
                      className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content"
                    >
                      {copied === 'Clone command' ? (
                        <>
                          <FaCheck className="h-3 w-3 text-success" /> Copied
                        </>
                      ) : (
                        <>
                          <FaCopy className="h-3 w-3" /> Copy command
                        </>
                      )}
                    </button>
                    <p className="mt-2 text-[11px] leading-relaxed text-base-content/45">
                      {selectedRepo.visibility === 'public'
                        ? hasWrite
                          ? 'Public clone needs no token. Pushing needs your CLI token below.'
                          : 'Public repo: anyone can clone or browse it without signing in.'
                        : 'Username: Discord ID (or any name). Password: your CLI token below.'}
                    </p>
                  </div>
                </div>
              )}
            </aside>

            <main className="min-w-0 space-y-4">
              {!selectedRepo ? (
                <div className="rounded-[28px] bg-card p-8 text-center text-sm text-base-content/50">
                  Pick a repository to browse its files.
                </div>
              ) : (
                <>
                  <section className="rounded-[28px] bg-card p-4 sm:p-5">
                    <div className="flex flex-wrap items-start gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[16px] bg-primary-soft text-primary">
                        <FaCodeBranch className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-base font-semibold text-base-content sm:text-lg">
                          {selectedRepo.owner}/{selectedRepo.name}
                        </h2>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-base-content/45">
                          <span>
                            {selectedRepo.visibility === 'public'
                              ? 'Public'
                              : 'Private'}
                          </span>
                          <span>·</span>
                          <span>Branch {selectedRepo.defaultBranch}</span>
                          <span>·</span>
                          <span>
                            {hasWrite ? 'Read and write access' : 'Read only'}
                          </span>
                        </p>
                        {selectedRepo.description && (
                          <p className="mt-1.5 text-xs leading-relaxed text-base-content/50">
                            {selectedRepo.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void loadRepos();
                          void loadTree(selectedRepo.id, path);
                        }}
                        aria-label="Refresh files"
                        title="Refresh files"
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-field text-base-content/60 transition-colors hover:bg-tint-strong hover:text-base-content"
                      >
                        <FaSyncAlt
                          className={`h-3.5 w-3.5 ${
                            treeLoading ? 'animate-spin' : ''
                          }`}
                        />
                      </button>
                    </div>

                    {session.authenticated ? (
                      <div className="mt-4 rounded-[20px] bg-field p-3.5">
                        <p className="flex items-center gap-2 text-xs font-semibold text-base-content/70">
                          <FaKey className="h-3 w-3" /> CLI access token
                        </p>
                        {newToken ? (
                          <div className="mt-2">
                            <p className="text-[11px] leading-relaxed text-warning">
                              Copy this token now. It is shown once and cannot
                              be recovered later.
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <code className="min-w-0 flex-1 break-all rounded-[12px] bg-row px-3 py-2 text-[11px] text-base-content">
                                {newToken}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(newToken, 'CLI token')
                                }
                                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-row px-3 text-xs text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content"
                              >
                                {copied === 'CLI token' ? (
                                  <>
                                    <FaCheck className="h-3 w-3 text-success" />{' '}
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <FaCopy className="h-3 w-3" /> Copy
                                  </>
                                )}
                              </button>
                            </div>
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
                            Create a token to clone and push with the git CLI.
                            The owner&apos;s GitHub token is never shared with
                            you.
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
                            {session.token.configured
                              ? 'Rotate CLI token'
                              : 'Create CLI token'}
                          </button>
                          {session.token.configured && (
                            <button
                              type="button"
                              onClick={() => void revokeToken()}
                              disabled={tokenBusy}
                              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-error/80 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-50"
                            >
                              <FaTrash className="h-3 w-3" /> Revoke token
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-[20px] bg-field p-3.5">
                        <p className="flex items-center gap-2 text-xs font-semibold text-base-content/70">
                          <FaKey className="h-3 w-3" /> Public read access
                        </p>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-base-content/50">
                          This repo is public. Anyone can browse and clone it
                          without signing in. Sign in with Discord for private
                          repos or to push changes.
                        </p>
                      </div>
                    )}
                  </section>

                  <section
                    data-context-file-view={file ? file.path : undefined}
                    data-context-tree={path}
                    className="context-no-select rounded-[28px] bg-card p-4 sm:p-5"
                  >
                    {fileLoading ? (
                      <div className="space-y-3">
                        <div className="h-6 w-1/2 animate-pulse rounded-full bg-tint" />
                        <div className="h-64 animate-pulse rounded-[20px] bg-tint" />
                      </div>
                    ) : file ? (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void loadTree(selectedRepo.id, path)}
                            aria-label="Back to files"
                            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3 text-xs font-semibold text-base-content/70 transition-colors hover:bg-tint-strong hover:text-base-content"
                          >
                            <FaArrowLeft className="h-3 w-3" /> Files
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-base-content">
                              {file.name}
                            </p>
                            <p className="truncate text-[11px] text-base-content/45">
                              {file.path}
                              {file.size > 0
                                ? ` · ${formatSize(file.size)}`
                                : ''}
                              {file.sha ? ` · ${file.sha.slice(0, 7)}` : ''}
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

                        {editing ? (
                          <div className="mt-4 space-y-3">
                            <div className="flex flex-wrap items-center gap-2 rounded-[16px] bg-field px-3.5 py-2.5 text-xs text-base-content/50">
                              {hasWrite ? (
                                <>
                                  <FaSave className="h-3 w-3" /> Editing{' '}
                                  {file.path} on {selectedRepo.defaultBranch}
                                </>
                              ) : (
                                'You have read access only.'
                              )}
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
                              onChange={(event) =>
                                setCommitMessage(event.target.value)
                              }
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
                              {file.sha && (
                                <span className="text-[11px] text-base-content/40">
                                  Saves a commit to {file.ref}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : file.binary || file.tooLarge ? (
                          <div className="mt-4 rounded-[20px] bg-field p-5 text-center">
                            <p className="text-sm font-medium text-base-content/70">
                              {file.tooLarge
                                ? 'This file is too large for the web editor'
                                : 'This is a binary file'}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-base-content/45">
                              {file.tooLarge
                                ? 'Clone the repository with git to open it.'
                                : 'Open the raw file or clone the repository with git.'}
                            </p>
                            {rawUrl &&
                              (isImagePath(file.path) ? (
                                <img
                                  src={rawUrl}
                                  alt={file.name}
                                  className="mx-auto mt-4 max-h-[420px] max-w-full rounded-[16px] bg-panel object-contain"
                                />
                              ) : (
                                <a
                                  href={rawUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-4 inline-flex h-9 items-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-content"
                                >
                                  Open raw file
                                </a>
                              ))}
                          </div>
                        ) : (
                          <>
                            {filePreviewKind &&
                            viewMode === 'preview' &&
                            canPreviewFile ? (
                              filePreviewKind === 'markdown' ? (
                                <GitMarkdownPreview
                                  content={file.content ?? ''}
                                  resolveUrl={(url) =>
                                    resolveRepoPreviewUrl(
                                      selectedRepo.id,
                                      file.path,
                                      url,
                                    )
                                  }
                                />
                              ) : filePreviewKind === 'svg' ? (
                                <div className="mt-4 grid min-h-[320px] place-items-center overflow-auto rounded-[20px] bg-panel p-6">
                                  {rawUrl ? (
                                    <img
                                      src={rawUrl}
                                      alt={file.name}
                                      className="max-h-[min(68dvh,640px)] max-w-full object-contain"
                                    />
                                  ) : null}
                                </div>
                              ) : (
                                <iframe
                                  title={`Preview of ${file.name}`}
                                  sandbox=""
                                  srcDoc={file.content ?? ''}
                                  className="mt-4 h-[min(68dvh,640px)] min-h-[320px] w-full rounded-[20px] border-0 bg-panel"
                                />
                              )
                            ) : (
                              <pre
                                className="git-code mt-4 max-h-[min(68dvh,640px)] overflow-auto rounded-[20px] bg-panel text-xs text-base-content/90"
                                data-language={
                                  languageForPath(file.path) || 'plain text'
                                }
                              >
                                <code>
                                  {highlightLines(
                                    file.content ?? '',
                                    languageForPath(file.path),
                                  ).map((tokens, index) => (
                                    <span key={index} className="git-code-line">
                                      <span
                                        className="git-code-lineno"
                                        aria-hidden="true"
                                      >
                                        {index + 1}
                                      </span>
                                      <span className="git-code-linecontent">
                                        {tokens.length > 0 ? tokens : '\u200b'}
                                      </span>
                                    </span>
                                  ))}
                                </code>
                              </pre>
                            )}
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        {treeError && (
                          <p
                            role="alert"
                            className="mb-3 rounded-[16px] bg-error-soft px-3.5 py-2.5 text-xs leading-relaxed text-error"
                          >
                            {treeError}
                          </p>
                        )}
                        <div className="mb-3 flex flex-wrap items-center gap-1 text-xs">
                          <button
                            type="button"
                            onClick={() => void loadTree(selectedRepo.id, '')}
                            className="rounded-full px-2.5 py-1.5 font-medium text-primary hover:bg-primary-soft"
                          >
                            {selectedRepo.name}
                          </button>
                          {crumbs.map((segment, index) => {
                            const target = crumbs.slice(0, index + 1).join('/');
                            return (
                              <span
                                key={target}
                                className="flex items-center gap-1"
                              >
                                <span className="text-base-content/30">/</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void loadTree(selectedRepo.id, target)
                                  }
                                  className="rounded-full px-2.5 py-1.5 font-medium text-base-content/65 hover:bg-tint hover:text-base-content"
                                >
                                  {segment}
                                </button>
                              </span>
                            );
                          })}
                        </div>

                        {treeLoading ? (
                          <div className="space-y-2">
                            {[0, 1, 2, 3].map((item) => (
                              <div
                                key={item}
                                className="h-12 animate-pulse rounded-[16px] bg-tint"
                              />
                            ))}
                          </div>
                        ) : entries.length === 0 ? (
                          <p className="rounded-[20px] bg-field px-4 py-8 text-center text-xs text-base-content/45">
                            This folder is empty.
                          </p>
                        ) : (
                          <div className="space-y-1">
                            {path && (
                              <button
                                type="button"
                                onClick={() =>
                                  void loadTree(
                                    selectedRepo.id,
                                    crumbs.slice(0, -1).join('/'),
                                  )
                                }
                                className="flex w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left text-sm text-base-content/55 transition-colors hover:bg-tint"
                              >
                                <FaFolder className="h-3.5 w-3.5" /> ..
                              </button>
                            )}
                            {entries.map((entry) =>
                              entry.type === 'dir' ? (
                                <button
                                  key={entry.path}
                                  type="button"
                                  data-context-entry={entry.path}
                                  data-context-entry-type="dir"
                                  onClick={() =>
                                    void loadTree(selectedRepo.id, entry.path)
                                  }
                                  className="context-no-select flex w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left transition-colors hover:bg-tint"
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
                                  data-context-entry={entry.path}
                                  data-context-entry-type="file"
                                  onClick={() =>
                                    void loadFile(selectedRepo.id, entry.path)
                                  }
                                  className="context-no-select flex w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left transition-colors hover:bg-tint"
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
                      </>
                    )}
                  </section>
                </>
              )}
            </main>
          </div>
        )}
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

export default GitPage;
