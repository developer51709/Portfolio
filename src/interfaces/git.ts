/** Contracts shared by the commission git page, the admin Git page and the server. */
export type GitScope = 'read' | 'write';
export type GitVisibility = 'private' | 'public' | 'unlisted';
export interface GitRepo {
  id: string;
  owner: string;
  name: string;
  defaultBranch: string;
  description: string;
  /** GitHub's own visibility; does not control access on the git subdomain. */
  private: boolean;
  /** Public repos are listed for everyone; unlisted repos need a direct link. */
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

export interface GitRelease {
  id: string;
  tag: string;
  name: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string;
  htmlUrl: string;
  author: string;
}

export interface GitReleasesResponse {
  repoId: string;
  releases: GitRelease[];
}

export interface GitReadmeResponse {
  repoId: string;
  path: string;
  content: string;
}

export interface CommissionEnvView {
  id: string;
  key: string;
  secret: boolean;
  updatedAt: string;
  /** Present for the owner and in admin views only. */
  value?: string;
}

export interface CommissionDomainView {
  id: string;
  domain: string;
  subdomain: string;
  hostname: string;
  status: 'pending-ns' | 'active';
  nameservers: string[];
  createdAt: string;
  error: string;
}

export interface CommissionHostView {
  id: string;
  repoId: string;
  name: string;
  hostname: string;
  platform: string;
  online: boolean;
  port: number;
  appStatus: string;
  tunnelStatus: string;
  version: string;
  createdAt: string;
  lastSeen: string;
}

export interface CommissionCommandView {
  id: string;
  repoId: string;
  hostId: string;
  type: string;
  args: string[];
  summary: string;
  status: 'pending' | 'sent' | 'done' | 'failed';
  output: string;
  createdAt: string;
  sentAt: string;
  completedAt: string;
}

export type CommissionHostingMode = 'auto' | 'command' | 'systemd';

export interface CommissionServiceView {
  mode: CommissionHostingMode;
  setupScript: string;
  cli: string;
  unit: string;
  envFile: string;
}

export interface GitHostingResponse {
  repoId: string;
  scope: GitScope;
  canManage: boolean;
  owner: boolean;
  cloudflare: { configured: boolean };
  runtime: {
    runCommand: string;
    installCommand: string;
    port: number;
    autoStart: boolean;
  };
  service: CommissionServiceView;
  env: CommissionEnvView[];
  key: GitTokenInfo;
  tunnel: { configured: boolean; hostnames: string[] };
  domains: CommissionDomainView[];
  hosts: CommissionHostView[];
  commands: CommissionCommandView[];
  cli: { install: string; nyx: string };
}

export interface GitDomainSetupResponse {
  pending: boolean;
  domain: CommissionDomainView;
  nameservers: string[];
  message: string;
}
