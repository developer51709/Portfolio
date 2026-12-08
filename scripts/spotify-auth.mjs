#!/usr/bin/env node
/**
 * One-time Spotify authorization for the listening page.
 *
 * The recently-played and currently-playing endpoints are private to an
 * account, so the site needs a refresh token belonging to its owner. This script
 * runs the authorization-code flow, prints the token, and can write it into
 * `.env` for you.
 *
 *   npm run spotify:auth
 *   npm run spotify:auth -- --write            save SPOTIFY_REFRESH_TOKEN in .env
 *   npm run spotify:auth -- --code <code>      exchange a code you already have
 *   npm run spotify:auth -- --redirect <uri>   use a different redirect URI
 *
 * The redirect URI must be listed on the Spotify app (Dashboard → your app →
 * Edit settings → Redirect URIs). The default, http://127.0.0.1:8888/callback,
 * works when you run this on the machine whose browser you use. On a headless
 * VM, SSH-forward the port (`ssh -L 8888:127.0.0.1:8888 user@vm`) or paste the
 * code from the URL you were redirected to with `--code`.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCOPES = ['user-read-recently-played', 'user-read-currently-playing'];
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

/** Minimal KEY=VALUE reader, so the script works before any .env tooling. */
function readEnvFile() {
  try {
    const values = {};
    for (const line of readFileSync(envFile, 'utf8').split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
    return values;
  } catch {
    return {};
  }
}

const fileEnv = readEnvFile();
const clientId = process.env.SPOTIFY_CLIENT_ID || fileEnv.SPOTIFY_CLIENT_ID;
const clientSecret =
  process.env.SPOTIFY_CLIENT_SECRET || fileEnv.SPOTIFY_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  console.error(
    'SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET must be set (in the environment or .env).',
  );
  process.exit(1);
}

const redirectUri = value('--redirect', 'http://127.0.0.1:8888/callback');

async function exchange(code) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }).toString(),
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.refresh_token) {
    console.error(
      `Token exchange failed (HTTP ${response.status}):`,
      body.error_description || body.error || 'no refresh_token returned',
    );
    process.exit(1);
  }
  return body;
}

function save(refreshToken) {
  let contents = '';
  try {
    contents = readFileSync(envFile, 'utf8');
  } catch {
    /* .env does not exist yet */
  }
  const line = `SPOTIFY_REFRESH_TOKEN=${refreshToken}`;
  const next = /^SPOTIFY_REFRESH_TOKEN=.*$/m.test(contents)
    ? contents.replace(/^SPOTIFY_REFRESH_TOKEN=.*$/m, line)
    : `${contents.replace(/\s*$/, '')}\n${line}\n`;
  writeFileSync(envFile, next, { mode: 0o600 });
  console.log(`\nSaved SPOTIFY_REFRESH_TOKEN to ${envFile}`);
}

function finish(body) {
  console.log('\nRefresh token created.');
  if (flag('--write')) {
    save(body.refresh_token);
  } else {
    console.log('\nAdd this to .env (or re-run with --write):\n');
    console.log(`SPOTIFY_REFRESH_TOKEN=${body.refresh_token}\n`);
  }
  console.log('Then restart the service: nyxen service restart\n');
  process.exit(0);
}

const code = value('--code');
if (code) {
  finish(await exchange(code));
}

const authorizeUrl =
  'https://accounts.spotify.com/authorize?' +
  new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SCOPES.join(' '),
    redirect_uri: redirectUri,
    show_dialog: 'false',
  }).toString();

const redirect = new URL(redirectUri);
const canListen =
  redirect.hostname === '127.0.0.1' || redirect.hostname === 'localhost';

console.log('\nOpen this URL and approve access:\n');
console.log(authorizeUrl);
console.log(
  `\nRedirect URI (must be registered on the Spotify app): ${redirectUri}`,
);

if (!canListen) {
  console.log(
    '\nThe redirect is not loopback, so this script cannot capture the code.',
  );
  console.log(
    'Copy the `code` parameter from the URL you land on and run:\n' +
      `  npm run spotify:auth -- --code <code>${flag('--write') ? ' --write' : ''}\n`,
  );
  process.exit(0);
}

console.log(`\nWaiting for the redirect on ${redirectUri} …`);

const server = createServer(async (request, response) => {
  const incoming = new URL(request.url ?? '/', redirectUri);
  if (incoming.pathname !== redirect.pathname) {
    response.writeHead(404).end('Not found');
    return;
  }

  const error = incoming.searchParams.get('error');
  const received = incoming.searchParams.get('code');
  if (error || !received) {
    response.writeHead(400, { 'content-type': 'text/plain' });
    response.end(`Authorization failed: ${error ?? 'no code returned'}`);
    console.error(`\nAuthorization failed: ${error ?? 'no code returned'}`);
    server.close();
    process.exit(1);
  }

  response.writeHead(200, { 'content-type': 'text/plain' });
  response.end('Spotify is connected. You can close this tab.');

  const body = await exchange(received);
  server.close();
  finish(body);
});

server.listen(Number(redirect.port || 80), redirect.hostname, () => {
  console.log('Press Ctrl+C to cancel.\n');
});
