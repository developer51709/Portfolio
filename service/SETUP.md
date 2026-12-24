# Hosting Nyxen on the VM

The whole site runs on one Ubuntu VM: a single Node process serves the built
SPA and the API, stores all persistent data in MongoDB, and the Cloudflare
Tunnel puts it on `nyxen.dev`. The `nyxen` CLI and `service/setup.sh` /
`service/update.sh` manage all of it.

```
Cloudflare Tunnel ──▶ dist-server/server.mjs :8787 ──▶ dist/ (site)
                                                  ├──▶ server/routes/ (API)
                                                  └──▶ MongoDB (all persistent data)
```

The server is TypeScript in `server/`; `npm run build:server` bundles it into
one `dist-server/server.mjs`, so the VM needs no dependencies at runtime.

```
server/
  index.ts          entry point: listen, shutdown, signal handling
  config.ts         environment -> typed config
  app.ts            request pipeline: routes, MongoDB cache, CORS, /health
  static.ts         dist/ hosting with the SPA history fallback
  http/             adapter (node.ts), router, cache, response helpers
  routes/           one file per endpoint, returning WHATWG Response
  cards/            SVG card renderers, pure query -> markup
  services/         upstream clients shared by routes
```

Real paths are served from the same host: `/projects`, `/listening`, `/invoice/<id>`,
`/terms`, `/privacy`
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

| Variable                                                 | Purpose                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `PORT`                                                   | Local port, default `8787`                                   |
| `MONGODB_URI`                                            | MongoDB connection string for all persistent data            |
| `MONGODB_DB`                                             | Optional database name, default from URI or `nyxen`          |
| `DATA_DIR`                                               | Old local data, read once by the MongoDB migration           |
| `GITHUB_TOKEN`                                           | GitHub stats, contributions and cards                        |
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`            | Spotify profile card                                         |
| `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`              | Twitch profile                                               |
| `TWITCH_EXTENSION_CLIENT_ID` / `TWITCH_EXTENSION_SECRET` | Twitch panel extension                                       |
| `OXAPAY_MERCHANT_API_KEY` / `OXAPAY_SANDBOX`             | Sponsor checkout                                             |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET`            | Admin sign-in (`/admin`)                                     |
| `ADMIN_DISCORD_ID`                                       | The only Discord account allowed into `/admin`               |
| `DISCORD_BOT_TOKEN`                                      | Refreshes reviewer profiles from Discord                     |
| `LANYARD_API_KEY`                                        | Lanyard KV management from `/admin`                          |
| `ALLOWED_ORIGINS`                                        | Origins allowed to call `/api` directly                      |
| `STREAM_ORIGIN`                                          | Public base of the studio, e.g. `https://stream.nyxen.dev`   |
| `TWITCH_WHIP_URL`                                        | Optional relay override; default is Twitch's WHIP ingest     |
| `PUBLIC_URL`                                             | Public site base; email links and `nyxen tunnel test`        |
| `RESEND_API_KEY`                                         | Send and read mail through Resend                            |
| `RESEND_WEBHOOK_SECRET`                                  | Verifies Resend's `email.received` webhook                   |
| `EMAIL_DOMAIN`                                           | Domain the mailboxes use, default `nyxen.dev`                |
| `EMAIL_ORIGIN`                                           | Public base of the mail page, e.g. `https://email.nyxen.dev` |
| `EMAIL_HOSTS`                                            | Hostnames that serve the mail subdomain                      |
| `GIT_ORIGIN`                                             | Public base of the git portal, e.g. `https://git.nyxen.dev`  |
| `GIT_HOSTS`                                              | Hostnames that serve the git subdomain                       |
| `GIT_MAX_BODY_BYTES`                                     | Largest git push or fetch body relayed to GitHub             |

Keep this file root-owned (`chmod 600 .env`); the service reads it via
`EnvironmentFile`.

### Listening page

The `/listening` page reads a public stats.fm profile: no key, no registered
application and no Premium account of ours. It uses the recent streams, the track
that is playing with its real position (so the page gets a progress bar), and an
artist chart derived from those recent plays rather than stats.fm's top-list
endpoint, whose play counts are a paid feature.

The username is `listening.statsfm.username` in `gitprofile.config.ts`, so
changing it takes a rebuild and a service restart. The profile has to be public
and connected to Spotify on stats.fm, since stats.fm holds that authorization. A
paused player is normal and simply shows no current track, and a username stats.fm
does not know is reported as `reason: "not-found"` in the log; the page itself
only says listening is unavailable.

stats.fm rate limits callers and answers `429` with `Retry-After`, so the server
keeps to one call per second and pauses when it gets a 429 or repeated failures.
A snapshot is reused for 20 seconds, the page's poll interval, and the server
warms one at startup and serves the last one while refreshing it, so a visitor
never waits on stats.fm. Page polling costs a couple of calls a minute however
many people are looking.

### Admin console

`/admin` is a private console for the site owner, split into pages behind a
collapsible sidebar:

- **Overview** — uptime, API request counts, cache hit rate and what the site is
  showing right now.
- **SEO** — the page title and description.
- **Socials** — the social links and the Lanyard KV store.
- **Invoices** — create payment invoices, copy their private links, generate an
  OxaPay checkout and mark them paid or void.
- **Email** — mailboxes on your domain, the trusted-access list, Resend
  connection status and a preview of the branded receipt email.
- **Git repos** — commission repos from your GitHub account and the Discord
  clients allowed to read or write each one.
- **Site** — the GitHub username and the Discord id behind the presence card.

A new page is one entry in the sidebar registry in
`src/components/admin-page/index.tsx` plus its component.

Access is a Discord OAuth login whose account id must equal `ADMIN_DISCORD_ID`.

1. Discord Developer Portal → your application → OAuth2 → Redirects, add
   `https://nyxen.dev/api/admin/callback` (and
   `http://127.0.0.1:8787/api/admin/callback` if you browse the VM directly).
2. Set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `ADMIN_DISCORD_ID` in
   `.env`, then `nyxen service restart`.
3. Open `https://nyxen.dev/admin` and sign in.

What it writes:

- `documents/site-settings` — site title/description, GitHub username,
  Lanyard user id and social handles. `/api/site-settings` exposes these to the
  app, which merges them over `gitprofile.config.ts` at boot; clearing a field
  falls back to the repository config. Page titles and the description apply in
  the browser immediately, while crawler metadata still comes from the build.
- Lanyard KV changes go straight to Lanyard with `LANYARD_API_KEY`; the key is
  never sent to the browser.

The session cookie is HttpOnly, same-site, seven days, and stored in the
`sessions` collection in MongoDB, so a restart keeps you signed in.

### Invoices

Invoices are stored in the `documents/invoices` MongoDB document and issued from
`/admin` → Invoices. Each one gets an unguessable link at `/invoice/<id>`; the
public endpoint omits the client's email and the gateway's tracking id, so a
forwarded link shares the bill, not the contact details. "Create checkout" asks
OxaPay for a hosted payment page and stores its URL on the invoice, which the
client page then offers as a **Pay** button.

To put the links on a dedicated subdomain, point a wildcard CNAME at the tunnel
(`*.invoices.nyxen.dev` → the same tunnel hostname) and add a wildcard ingress
rule, then set:

```bash
INVOICE_ORIGIN=https://invoices.nyxen.dev
INVOICE_HOSTS=invoices.nyxen.dev,*.invoices.nyxen.dev
```

`INVOICE_HOSTS` is matched against the request's `Host`; `*` matches one label,
so `client.invoices.nyxen.dev` works without listing it. On those hosts
`/inv_…` redirects to the canonical `/invoice/…` page and `/` answers with a
small portal note instead of the portfolio. Unset the variables to keep links on
the main domain (`/invoice/<id>`); the console's copy button follows
`INVOICE_ORIGIN` when it is set.

### Email

The mail app lives at the root of its own subdomain (`https://email.nyxen.dev/`),
or at `/email` on the main site when `EMAIL_ORIGIN` is not set. It uses Resend
to send and receive mail from your domain. It has a Gmail-style inbox where you switch
between all configured mailboxes, read received mail, and compose or reply in
a branded wrapper that uses the site's colours and header. The same branded
template sends receipts for paid invoices: when an invoice is marked paid, the
payer can enter an optional email address on the invoice page to receive a
receipt as proof of payment.

Access is the owner plus the trusted-access list in `/admin` → Email. Everyone
signs in with Discord; the owner is `ADMIN_DISCORD_ID`, and everyone else must
have their Discord ID on the allowlist (partner, Twitch moderator or trusted
person). Removing someone from the list ends their access on the next request.
If you clear the session cookie or change the list, they are asked to sign in
again.

1. Add your domain (or sending subdomain) in Resend and verify its DNS records
   (SPF and DKIM). To receive mail, enable Resend receiving for the domain and
   add the MX record Resend shows. `EMAIL_DOMAIN` must match that domain.
2. In Cloudflare Tunnel, add `email.nyxen.dev` → `http://localhost:8787`.
3. Set these variables in `.env`, then restart:

   ```bash
   RESEND_API_KEY=re_...
   RESEND_WEBHOOK_SECRET=whsec_...
   EMAIL_DOMAIN=nyxen.dev
   EMAIL_ORIGIN=https://email.nyxen.dev
   EMAIL_HOSTS=email.nyxen.dev
   ```

4. Add `https://email.nyxen.dev/api/email/callback` to the Discord
   application's OAuth2 redirects (and
   `http://127.0.0.1:8787/api/email/callback` for local use).
5. In Resend, create a webhook for the `email.received` event pointing at
   `https://nyxen.dev/api/email/webhook`. Copy its signing secret into
   `RESEND_WEBHOOK_SECRET` and restart the service.
6. Open `/admin#email` to add mailboxes and allowlisted people. Open the mail
   page at `https://email.nyxen.dev` (or `/email` when `EMAIL_ORIGIN` is not
   set). A first `hello@<EMAIL_DOMAIN>` mailbox is created automatically.

Mail settings, mailboxes, the allowlist and a local copy of sent messages live
in the `documents/email` MongoDB document. Resend keeps the real mailboxes and
message bodies; received messages arrive as webhook metadata and their bodies
are read from Resend when opened. Asking for a receipt on a paid invoice sends
from the first mailbox named `billing`, `invoices`, `receipts` or `hello` (or
the first mailbox when none of those exist).

### Commission git

The commission git portal lives at the root of its own subdomain
(`https://git.nyxen.dev/`), or at `/git` on the main site when `GIT_ORIGIN`
is not set. Repositories stay in your GitHub account and are read and written
with the existing `GITHUB_TOKEN`; clients never receive that token or need a
GitHub account.

In `/admin#git`, add a repo from your GitHub account (or create a new repo),
choose its visibility on the git subdomain, and grant clients access when
needed. Visibility is separate from GitHub: a repo can stay private on GitHub
and still be public on the git subdomain.

- **Private** repos need a Discord sign-in and a grant to read. Clients see only
  the private repos granted to them.
- **Public** repos can be read, browsed and cloned by anyone without an
  account. Write access still needs a grant.

Clients sign in with Discord on the git subdomain. They can browse folders,
view files, and edit text files when their access includes write scope. Each
client can also create a personal CLI token on the page. The token works as
the git password for clone, fetch, commit and push:

```bash
git clone https://git.nyxen.dev/<owner>/<repo>.git
# Public repos: no username or password needed for clone and fetch
# Private repos or push: Username: your Discord ID (or any name)
# Password: the CLI token from the git page
```

The server checks the client's live grant on every request, then relays Git
smart HTTP to GitHub with `GITHUB_TOKEN`; it never sends that token to the
client or the host. Removing a client ends their web and CLI write access at
once; public repos stay readable by anyone. The client can revoke or rotate
their own CLI token on the page.

1. Give `GITHUB_TOKEN` read and write access to the commission repositories
   (a fine-grained token with repository contents read/write, or a classic
   token with `repo` scope for private repos).
2. In Cloudflare Tunnel, add `git.nyxen.dev` → `http://localhost:8787`.
3. Set these variables in `.env`, then restart:

   ```bash
   GIT_ORIGIN=https://git.nyxen.dev
   GIT_HOSTS=git.nyxen.dev
   ```

4. Add `https://git.nyxen.dev/api/git/callback` (and
   `http://127.0.0.1:8787/api/git/callback` for local use) to the Discord
   application's OAuth2 redirects.
5. Open `/admin#git` to add repos and client Discord IDs. Open
   `https://git.nyxen.dev` to see what a client sees.

Commission repos, grants and hashed CLI tokens live in the `documents/git`
MongoDB document. Only the SHA-256 hash and a short hint of each CLI token are
stored; delete a grant to revoke access to that repo. Removing a repo from the
admin page does not delete it on GitHub. Git pushes are limited to
`GIT_MAX_BODY_BYTES` (50 MB by default).

### Studio (content and live stream)

The studio lives at `/stream` and at the root of a `stream.` subdomain. It has
two tabs:

- **Content** (the site owner only): creator tools. The first tool is an **intro
  video** maker for TikTok and YouTube Shorts. It draws a 1080 x 1920 vertical
  video on a canvas with the same palette and animated background as the
  starting soon and break screens, animates text slides through the chosen
  transition (Rise, Slide or Pop), and records the result in the browser to an
  MP4 (or WebM where MP4 recording is unsupported). The draft text is kept in
  the browser's local storage. Nothing is rendered on the server.
- **Live stream**: the stream control room described below.

Going
live starts the broadcast on the server: this host runs `chrome-headless-shell`
(a small headless Chromium from Chrome for Testing) on one page of the site,
`/broadcast`. The studio tab only captures a screen or camera and hands it to
that page over WebRTC; the page draws the 1920 x 1080 picture with the covers
and overlays and publishes it to Twitch over WHIP (WebRTC). Because the Twitch
connection lives on the VM, reloading or closing the studio page, or moving to
another tab, does not end the stream: viewers keep the covers and overlays on a
dark frame until a studio links a capture again. The stream key stays in
the `documents/stream` MongoDB document and never reaches a browser; the
broadcast page carries a one-time token instead.

1. Point a tunnel hostname at the site: add `stream.nyxen.dev` →
   `http://localhost:8787` in Zero Trust → Networks → Tunnels.
2. Set `STREAM_ORIGIN=https://stream.nyxen.dev` in `.env`, then restart.
3. The studio signs in with the same Discord application as `/admin`, so add
   `https://stream.nyxen.dev/api/stream/callback` (and
   `http://127.0.0.1:8787/api/stream/callback` for local use) to its OAuth2
   redirects.
4. Open the studio and paste the channel's stream key from the Twitch dashboard
   (Settings → Stream). It is stored with the other server data, file mode 0600.

Once `STREAM_ORIGIN` is set, `/stream` on every other host redirects to the
subdomain, so the studio has one address. Invite links point there too.

The studio is the control room: a preview of the captured source at the top,
the scene buttons under it, mic mute, camera on/off (the camera stops and
restarts while the broadcast keeps running), viewer count and uptime, a live
chat panel
with delete, timeout and ban, plus quick actions: clear chat, announce, create
a clip, add a stream marker and change the stream title. Chat and those actions
use Twitch's API with the owner's token, so reconnect Twitch in the admin
console once after upgrading: the connection now asks for chat, moderation and
broadcast permissions. A saved connection from before that lacks them, and the
studio will say so.

OBS is then optional for the broadcast: pick a screen or camera in the studio
and press **Go live**. Keep OBS open only for camera and scene composition, and
add `/overlay/scene` as a browser source — that one source follows the scene
buttons in the studio, so a phone can switch to the starting or break screen.
Both cover screens fill the whole frame with the site background, and the
studio keeps the microphone muted while either one is on screen. The preview
shows the same picture the viewers get, overlays included.

The stream started from the site carries those overlays itself. The broadcast
page composes one 1920 x 1080 picture from the capture plus the same covers,
alert box, donation goal, subathon clock and chat corner, and sends that picture to Twitch,
so no OBS is needed for them. That page runs on the VM and never hides, so the
overlays keep their full frame rate whatever the studio tab does.

`service/setup.sh` installs `chrome-headless-shell` into
`/usr/local/lib/chrome-headless-shell` (about 280 MB on disk) together with
its shared libraries. It also checks and installs missing libraries when the
browser is already present; `service/update.sh` does the same. The browser
starts only when a broadcast starts and
stops when it ends, so an offline studio costs no memory; a live broadcast
uses about 200 MB of RAM without a capture and about 270-360 MB with one
attached, plus part of one CPU core. Chrome runs in low-end mode so its
internal caches stay small; the picture stays 1920 x 1080 at 30 fps. Set
`BROADCAST_BROWSER=/path/to/browser` in `.env` to use another Chromium
instead.

The studio's **Overlays** card lists every overlay with a settings button. The
alert box, donation goal, subathon clock and chat corner also have a switch: turned off,
their OBS source draws nothing, so it can stay in OBS while it is hidden. The
starting soon and break screens have no switch; the stream scene alone shows
or hides them. The switches live on the server, so every device follows them on
its next poll. The settings button opens a sheet with that overlay's title,
message, times or goal, plus its OBS link; the values live in the site settings,
so the admin console and the studio change the same ones. Only the owner and a
producer may save them.

Publishing needs HTTPS (or `localhost`) in the studio, about 6 Mbit/s of
upload from it, and a browser that offers H.264; the broadcast browser on the
VM needs outbound access to Twitch. If Twitch refuses the connection, the
studio shows its reason; a rejected key is reported as such on the next try.
The studio says "live" only after the media connection to Twitch is up, so the
channel is really live at that point. A capture larger than 1080p is scaled
down and capped at 6 Mbit/s, and a capture with no sound sends a silent audio
track, because Twitch's ingest expects audio and video. If the Twitch
connection drops later, the broadcast stops and the studio says so.

### Stream invites

Collaborators join without an account. The owner creates a link in the studio
for one role and sends it however they like. A link is single use, expires
(1–168 hours), and is stored only as a SHA-256 hash, so the file on disk cannot
recreate it. Redeeming a link sets an HttpOnly, same-site session cookie for 12
hours; revoking the invite ends that session too.

| Role         | Can do                                                   |
| ------------ | -------------------------------------------------------- |
| Producer     | Start and stop the broadcast, switch scenes, send alerts |
| Overlay crew | Switch scenes and send alerts                            |
| Owner        | Everything, plus the stream key and the invites          |

An invite grants the studio only. It cannot open `/admin`, read the stream key
or change site settings.

### Twitch panel extension

The panel below the stream is a separate build, because Twitch serves it from
its own CDN instead of this site:

```bash
npm run build:extension
```

That writes `dist-extension/` and zips it to
`twitch-extension/panel-extension.zip`. Upload that ZIP under **Files** in the
Extensions Manager, and set **Panel Viewer Path** to `index.html` and **Panel
Height** to `500`.

The build bakes in the site origin for the panel's API call. It defaults to
`https://nyxen.dev`; set `VITE_PANEL_API_ORIGIN` before the build when the site
lives somewhere else. The panel calls `/api/twitch/extension/panel` from
Twitch's origin, and that route answers `access-control-allow-origin: *`, so it
works even when `ALLOWED_ORIGINS` lists only this site.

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
nyxen update                 # pull, build, refresh, migrate to MongoDB once, restart
nyxen build                  # rebuild the site and the server only
```

## 6. Verify

```bash
curl -s http://127.0.0.1:8787/health
curl -sI http://127.0.0.1:8787/projects | head -3        # 200 text/html
curl -sI http://127.0.0.1:8787/assets/$(ls dist/assets | head -1)
curl -si http://127.0.0.1:8787/api/cards/profile | head -5
```

`/health` reports cache hit/miss/stale counters. Cache entries live in the
`cache_entries` collection in MongoDB, keyed per route and query. A route declares its own lifetime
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
- **A page 404s under its path** — the host must be running the new build; check
  `curl -sI http://127.0.0.1:8787/projects`.
- **API 502** — the server logs the failing route; usually a missing credential
  for that route (`/health` and the log line name it).
- **Broadcast fails with `libgbm.so.1: cannot open shared object file`** — the
  broadcast browser is missing a system library. Run
  `sudo ./service/setup.sh --no-build` (or `nyxen update`) to install the
  browser libraries, then press **Go live** again.
- **Tunnel is up but 502** — the host is down or on a different port; run
  `nyxen status`.
