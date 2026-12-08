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

| Variable                                      | Purpose                                    |
| --------------------------------------------- | ------------------------------------------ |
| `PORT`                                        | Local port, default `8787`                 |
| `DATA_DIR`                                    | Persistent cache, default `/var/lib/nyxen` |
| `GITHUB_TOKEN`                                | GitHub stats, contributions and cards      |
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` | Spotify profile + now playing              |
| `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`   | Twitch profile                             |
| `OXAPAY_MERCHANT_API_KEY` / `OXAPAY_SANDBOX`  | Sponsor checkout                           |
| `ALLOWED_ORIGINS`                             | Origins allowed to call `/api` directly    |
| `PUBLIC_URL`                                  | Used by `nyxen tunnel test`                |

Keep this file root-owned (`chmod 600 .env`); the service reads it via
`EnvironmentFile`.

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
