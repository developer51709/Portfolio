/**
 * Contracts for the admin console (`/admin`).
 *
 * These mirror `server/routes/admin.ts`: the server owns validation, sessions and
 * every secret, so the client only ever sees its own account, the editable
 * settings and whether each integration is configured.
 */

export interface AdminUser {
  id: string;
  username: string;
  avatar: string | null;
}

export interface AdminSession {
  authenticated: boolean;
  user: AdminUser | null;
  configured: {
    discord: boolean;
    adminId: boolean;
  };
}

export type ListeningSource = 'spotify' | 'listenbrainz' | 'statsfm';

export interface SiteSettings {
  seo: { title: string; description: string };
  github: { username: string };
  lanyard: { userId: string };
  listening: {
    source: ListeningSource;
    listenbrainzUsername: string;
    statsfmUsername: string;
  };
  social: Record<string, string>;
  updatedAt: string | null;
}

export interface AdminIntegrations {
  lanyard: {
    keyConfigured: boolean;
    userId: string;
  };
  listenbrainz: {
    tokenConfigured: boolean;
    username: string;
  };
  spotify: {
    appConfigured: boolean;
    connected: boolean;
    account: {
      id: string;
      displayName: string;
      /** Spotify's Web API needs Premium; `null` when the plan is unknown. */
      premium: boolean | null;
    } | null;
  };
}

export interface AdminSettingsResponse {
  settings: SiteSettings;
  integrations: AdminIntegrations;
}

export interface LanyardKey {
  key: string;
  value: string;
}

export interface LanyardListResponse {
  userId: string;
  keys: LanyardKey[];
}
