/**
 * The Niko bot values `/api/niko` returns. Every field is nullable because a
 * partial upstream answer is still useful; `available` says whether the bot's
 * public API was reachable at all.
 */
export interface NikoStatus {
  available: boolean;
  name: string | null;
  version: string | null;
  ready: boolean | null;
  online: boolean | null;
  guilds: number | null;
  users: number | null;
  commands: number | null;
  latencyMs: number | null;
  uptimeSeconds: number | null;
  shards: number | null;
  cogs: number | null;
  lavalinkNodes: number | null;
  avatarUrl: string | null;
  fetchedAt: string;
  error?: string;
}
