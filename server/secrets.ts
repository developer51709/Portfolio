/**
 * Secrets the admin page writes at runtime, kept out of the site config and away
 * from the browser.
 *
 * `DATA_DIR/secrets.json` is written owner-only and is never served. The Spotify
 * refresh token lives here (rather than only in `.env`) so connecting an account
 * from the admin page works without editing files on the VM.
 */
import path from 'node:path';
import { JsonStore } from './store.ts';

export interface SpotifyAccount {
  id: string;
  displayName: string;
  /**
   * `product` from `/me`: the Web API needs Premium, so the console can say
   * upfront why live listening is refused instead of blaming a scope. `null`
   * when the authorization predates the `user-read-private` scope.
   */
  premium: boolean | null;
}

export interface StoredSecrets {
  spotifyRefreshToken: string;
  spotifyAccount: SpotifyAccount | null;
}

const defaults = (): StoredSecrets => ({
  spotifyRefreshToken: '',
  spotifyAccount: null,
});

const stores = new Map<string, JsonStore<StoredSecrets>>();

function storeFor(dataDir: string): JsonStore<StoredSecrets> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore(path.join(dataDir, 'secrets.json'), defaults());
    stores.set(dataDir, store);
  }
  return store;
}

export async function readSecrets(dataDir: string): Promise<StoredSecrets> {
  return storeFor(dataDir).read();
}

/** The stored token, falling back to the one in `.env` for existing installs. */
export async function spotifyRefreshToken(dataDir: string): Promise<string> {
  const stored = await readSecrets(dataDir);
  return stored.spotifyRefreshToken || process.env.SPOTIFY_REFRESH_TOKEN || '';
}

export async function spotifyAccount(
  dataDir: string,
): Promise<SpotifyAccount | null> {
  return (await readSecrets(dataDir)).spotifyAccount;
}

export async function saveSpotifyAuthorization(
  dataDir: string,
  refreshToken: string,
  account: SpotifyAccount | null,
): Promise<void> {
  await storeFor(dataDir).update((current) => ({
    ...current,
    spotifyRefreshToken: refreshToken,
    spotifyAccount: account,
  }));
}

export async function clearSpotifyAuthorization(
  dataDir: string,
): Promise<void> {
  await storeFor(dataDir).update((current) => ({
    ...current,
    spotifyRefreshToken: '',
    spotifyAccount: null,
  }));
}
