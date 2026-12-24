/** Contracts shared by the commission git page, the admin Git page and the server. */
export type GitScope = 'read' | 'write';
export type GitVisibility = 'private' | 'public';
export interface GitRepo {
  id: string;
  owner: string;
  name: string;
  defaultBranch: string;
  description: string;
  /** GitHub's own visibility; does not control access on the git subdomain. */
  private: boolean;
  /** Public repos can be read and cloned by anyone on the git subdomain. */
  visibility: GitVisibility;
  createdAt: string;
}

export interface GitAccessEntry {
  id: string;
  repoId: string;
  discordId: string;
  label: string;
  scope: GitScope;
  createdAt: string;
}

export interface GitUser {
  id: string;
  username: string;
  avatar: string | null;
  role: 'owner' | 'client';
  label: string;
}

export interface GitTokenInfo {
  configured: boolean;
  hint: string;
  createdAt: string;
}

export interface GitSessionResponse {
  authenticated: boolean;
  user: GitUser | null;
  configured: {
    discord: boolean;
    github: boolean;
  };
  gitOrigin: string;
  token: GitTokenInfo;
}

export interface GitRepoAccess extends GitRepo {
  scope: GitScope;
  cloneUrl: string;
}

export interface GitReposResponse {
  repos: GitRepoAccess[];
}

export interface GitTreeEntry {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'submodule' | 'symlink';
  size: number;
  sha: string;
}

export interface GitTreeResponse {
  repoId: string;
  path: string;
  ref: string;
  entries: GitTreeEntry[];
}

export interface GitFileResponse {
  repoId: string;
  ref: string;
  name: string;
  path: string;
  sha: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
  content: string | null;
}

export interface GitAdminRepo extends GitRepo {
  access: GitAccessEntry[];
}

export interface GitAdminState {
  configured: {
    github: boolean;
  };
  account: {
    login: string;
    name: string;
    avatar: string;
  } | null;
  error: string;
  gitUrl: string;
  repos: GitAdminRepo[];
}

export interface GitAvailableRepo {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  description: string;
  private: boolean;
  updatedAt: string;
  htmlUrl: string;
  canPush: boolean;
}

export interface GitAvailableReposResponse {
  account: {
    login: string;
    name: string;
    avatar: string;
  };
  repos: GitAvailableRepo[];
}
