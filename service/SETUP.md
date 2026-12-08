# Hosting Nyxen on the VM

The whole site runs on one Ubuntu VM: a single Node process serves the built
SPA and the API, caches API responses on the persistent disk, and the Cloudflare
Tunnel puts it on `nyxen.dev`. The `nyxen` CLI and `service/setup.sh` /
`service/update.sh` manage all of it.

```
Cloudflare Tunnel ──▶ dist-server/server.mjs :8787 ──▶ dist/ (site)
                                                  ├──▶ server/routes/ (API)
                                                  └──▶ /var/lib/nyxen/cache
```

The server is TypeScript in `server/`; `npm run build:server` bundles it into
one `dist-server/server.mjs`, so the VM needs no dependencies at runtime.

```
server/
  index.ts          entry point: listen, shutdown, signal handling
  config.ts         environment -> typed config
  app.ts            request pipeline: routes, disk cache, CORS, /health
  static.ts         dist/ hosting with the SPA history fallback
  http/             adapter (node.ts), router, cache, response helpers
  routes/           one file per endpoint, returning WHATWG Response
  cards/            SVG card renderers, pure query -> markup
  services/         upstream clients shared by routes
```

Real paths are served from the same host: `/commissions`, `/terms`, `/privacy`
and `/projects` answer with the app shell, so the site no longer uses `#/…`.

## 1. Create the VM

Ubuntu 22.04 or 24.04, 1 vCPU / 1 GB RAM is enough to start, with the persistent
disk mounted at `/var/lib`. Open no inbound ports — the tunnel is outbound only.

## 2. Install

```bash
sudo apt-get update && sudo apt-get install -y git curl
git clone https://github.com/developer51709/Portfolio.git nyxen
cd nyxen
```

Install Node 20, Python 3 (with venv/pip, for later jobs) and cloudflared:

```bash
# Node 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo bash -
sudo apt-get install -y nodejs python3 python3-venv python3-pip

# cloudflared (or let `nyxen tunnel setup` download it)
sudo mkdir -p /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared
```

Then let the repository install itself — it creates `.env` from
`server/.env.example`, creates `/var/lib/nyxen`, builds the site and the server,
installs `nyxen.service` and puts `nyxen` on PATH:

```bash
cd ~/nyxen
sudo ./service/setup.sh
```

Re-running it is safe. Use `service/update.sh` for later changes.

## 3. Configure

```bash
nyxen edit-env          # opens .env, mode 600
sudo systemctl restart nyxen
nyxen status
```

| Variable                                      | Purpose                                        |
| --------------------------------------------- | ---------------------------------------------- |
| `PORT`                                        | Local port, default `8787`                     |
| `DATA_DIR`                                    | Persistent cache, default `/var/lib/nyxen`     |
| `GITHUB_TOKEN`                                | GitHub stats, contributions and cards          |
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` | Spotify profile + listening page               |
| `SPOTIFY_REFRESH_TOKEN`                       | Listening page (recently played/now playing)   |
| `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`   | Twitch profile                                 |
| `OXAPAY_MERCHANT_API_KEY` / `OXAPAY_SANDBOX`  | Sponsor checkout                               |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Admin sign-in (`/admin`)                       |
| `ADMIN_DISCORD_ID`                            | The only Discord account allowed into `/admin` |
| `LANYARD_API_KEY`                             | Lanyard KV management from `/admin`            |
| `ALLOWED_ORIGINS`                             | Origins allowed to call `/api` directly        |
| `PUBLIC_URL`                                  | Used by `nyxen tunnel test`                    |

Keep this file root-owned (`chmod 600 .env`); the service reads it via
`EnvironmentFile`.

### Listening page

The `/listening` page reads recently played tracks and the current track, which
Spotify only exposes to the account itself. Once the client id and secret are
in `.env`, create the account authorization:

```bash
npm run spotify:auth                    # opens an authorize URL, listens on 127.0.0.1:8888
npm run spotify:auth -- --write         # …and writes SPOTIFY_REFRESH_TOKEN into .env
nyxen service restart
```

The redirect URI (`http://127.0.0.1:8888/callback` by default) must be listed on
the Spotify app under Dashboard → Edit settings → Redirect URIs. On a headless
VM either forward the port (`ssh -L 8888:127.0.0.1:8888 user@vm`) or approve,
copy the `code` parameter from the URL you land on, and run
`npm run spotify:auth -- --code <code> --write`.

Spotify requires a Premium account for the Web API, so a free account is a
normal failure, not a bug. `/api/spotify-listening` reports why it cannot show
anything in a `reason` field — `premium` for Spotify's `403 PREMIUM_REQUIRED`,
`scope` when the authorization never granted `user-read-recently-played`, `auth`
when the token itself was rejected — and logs the cause; the public page only
says listening is unavailable. The admin console reads the account's `product`
(through the `user-read-private` scope) and says whether the connection is
Premium or Free.

### ListenBrainz and stats.fm modes

`/admin` → Listening switches the page between Spotify, ListenBrainz and
stats.fm. Both of the latter read a public profile, so neither needs a key or
Premium. In ListenBrainz mode the page reads scrobbles from the public API:
recent listens, the one currently playing and a weekly artist chart. Save a
username there (or set `LISTENBRAINZ_USERNAME` as the default). No API key is
needed; an optional `LISTENBRAINZ_TOKEN` from listenbrainz.org/settings only
raises the rate limit for the server's address.

ListenBrainz usually publishes no track durations and no playback position, so
the progress bar and the "listened" totals are omitted rather than shown as
zero. Cover art is built from the Cover Art Archive when ListenBrainz matched the
listen to a release with art. A username ListenBrainz does not know is reported
as `reason: "not-found"` on the API and in the server log; the page itself only
says listening is unavailable.

stats.fm mode reads a public stats.fm profile instead: the recent streams, the
track that is playing with its real position (so the page gets a progress bar),
and an artist chart derived from those recent plays rather than its top-list
endpoint, whose play counts are a paid feature. The profile has to be public and
connected to Spotify on stats.fm, since stats.fm holds that authorization; its
username goes in the console or `STATSFM_USERNAME`. A paused player is normal
and simply shows no current track.

Settings from the old Last.fm mode are migrated on read: a stored `lastfm`
source is treated as `listenbrainz`, and the Last.fm username is not carried
over because the accounts are different — set it in the console once.

Without the token the page still renders and says listening is not connected;
`/health` and the server log are unaffected.

Both third-party APIs rate limit callers and punish bursts: MetaBrainz blocks
the address (a block shows up as dropped connections, not a 429) and stats.fm
answers 429 with `Retry-After`. So the server keeps to one call per second,
spreads its calls out when a response says the budget is nearly spent, and pauses
when it gets a 429 or repeated failures. A snapshot is reused for a minute, so
page polling costs a couple of calls a minute however many people are looking.
Setting `LISTENBRAINZ_TOKEN` raises the budget for ListenBrainz only.

### Admin console

`/admin` is a private console for the site owner: site settings, Lanyard KV and
the Spotify connection. Access is a Discord OAuth login whose account id must
equal `ADMIN_DISCORD_ID`.

1. Discord Developer Portal → your application → OAuth2 → Redirects, add
   `https://nyxen.dev/api/admin/callback` (and
   `http://127.0.0.1:8787/api/admin/callback` if you browse the VM directly).
2. Set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `ADMIN_DISCORD_ID` in
   `.env`, then `nyxen service restart`.
3. Open `https://nyxen.dev/admin` and sign in.

What it writes:

- `DATA_DIR/site-settings.json` — site title/description, GitHub username,
  Lanyard user id and social handles. `/api/site-settings` exposes these to the
  app, which merges them over `gitprofile.config.ts` at boot; clearing a field
  falls back to the repository config. Page titles and the description apply in
  the browser immediately, while crawler metadata still comes from the build.
- `DATA_DIR/secrets.json` (mode 0600, never served) — the Spotify refresh token
  stored when you connect an account from the page. The listening route prefers
  it over `SPOTIFY_REFRESH_TOKEN`, so the page works without editing `.env`.
- Lanyard KV changes go straight to Lanyard with `LANYARD_API_KEY`; the key is
  never sent to the browser.

The session cookie is HttpOnly, same-site, seven days, and kept in memory: a
service restart signs you out but changes nothing else.

## 4. Cloudflare Tunnel

```bash
nyxen tunnel setup     # asks for the connector token, installs nyxen-tunnel.service
nyxen tunnel status
nyxen tunnel test https://nyxen.dev
```

In Zero Trust → Networks → Tunnels, create a tunnel, then point two public
hostnames at `http://localhost:8787`:

- `nyxen.dev` (and `www.nyxen.dev`) — the site
- `api.nyxen.dev` — optional, only if something else needs the API directly

`nyxen tunnel dev` runs a temporary `trycloudflare.com` tunnel for testing.

## 5. Everyday commands

```bash
nyxen status                 # service state + local health
nyxen service logs           # follow journald output
nyxen service restart
nyxen update                 # git pull, npm ci, rebuild, refresh unit, restart
nyxen build                  # rebuild the site and the server only
```

## 6. Verify

```bash
curl -s http://127.0.0.1:8787/health
curl -sI http://127.0.0.1:8787/commissions | head -3     # 200 text/html
curl -sI http://127.0.0.1:8787/assets/$(ls dist/assets | head -1)
curl -si http://127.0.0.1:8787/api/cards/profile | head -5
```

`/health` reports cache hit/miss/stale counters. Cache entries are JSON files in
`DATA_DIR/cache`, keyed per route and query. A route declares its own lifetime
where it is registered in `server/app.ts` (`ttlSeconds`), and stale entries are
served for up to `STALE_TTL_SECONDS` while refreshing behind the response.

## 7. Retire the old hosts

Once the tunnel works, point `nyxen.dev` DNS at the tunnel and remove the Vercel
project's production domain, then unpublish the Freebuff Sites preview if it is
no longer wanted. The API keys in Vercel no longer need to exist: the VM's `.env`
is now the only copy.

## Troubleshooting

- **Service exits immediately** — `nyxen service logs`; usually a missing
  `dist-server/server.mjs` or `dist/index.html` (run `nyxen build`) or a port
  already in use.
- **The site went down after a pull** — the installed unit still started the old
  entry point. `nyxen update` rebuilds and re-renders the unit, and starts the
  service when systemd left it in the failed state.
- **`/commissions` 404s** — the host must be running the new build; check
  `curl -sI http://127.0.0.1:8787/commissions`.
- **API 502** — the server logs the failing route; usually a missing credential
  for that route (`/health` and the log line name it).
- **Tunnel is up but 502** — the host is down or on a different port; run
  `nyxen status`.
