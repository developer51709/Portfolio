<p align="center">
  <a href="https://sorenthedev.indevs.in">
    <img src="https://sorenthedev.indevs.in/api/cards/profile" width="100%" alt="Soren's GitHub stats card" />
  </a>
</p>

<p align="center">
  <sub>Live GitHub stats and language mix — one minimal, self-hosted card.</sub>
</p>

<p align="center">
  <a href="https://sorenthedev.indevs.in">🌐 Website</a> ·
  <a href="https://discord.com/users/1052690741874401360">💬 Discord</a> ·
  <a href="mailto:hello@nyxen.dev">✉️ Email</a> ·
  <a href="https://github.com/developer51709?tab=followers">⭐ Follow</a> ·
  <a href="https://github.com/developer51709/developer51709/tree/d4aac28a12da5eb7afdb61b256d5674d24783e23/public_keys">🔐 Public Keys</a>
</p>

---

## Commission git portal

The git portal lives at `https://git.nyxen.dev` (or `/git` on the main site).

- The landing page lists my public repositories. Sign in with Discord to see private commission repositories.
- Each repository page has the same layout as GitHub:
  - **Code**: file tree, README, and a file viewer with Preview, Code and Edit modes.
  - **Releases**: release notes from GitHub.
  - **Hosting**: runtime settings, environment variables, commission keys, custom domains, connected hosts and remote commands.
- Clone a repository over HTTPS with `https://git.nyxen.dev/<owner>/<repo>.git`.
- A GitHub token (`GITHUB_TOKEN`) reads and writes the repositories. The Discord app also needs `<git-origin>/api/git/callback` as a redirect URI.

## `nyx` CLI

The `nyx` CLI installs and runs a commission repository on a client VM or local machine. It also keeps the app under remote control from the site and MCP.

```sh
curl -fsSL https://<site>/cli/install | sh
nyx setup <commission-key>
```

The installer downloads `nyx` from `<site>/cli/nyx` into `/usr/local/bin` when it is writable, otherwise `~/.local/bin` (set `NYX_BIN_DIR` to change it).
It adds that folder to your PATH in your shell profile when it is not there already.
`nyx setup` registers the machine as a host, clones the repository into `~/nyx/<repo>`, writes the environment file, runs the install command, runs the project hosting setup script when it has one, and starts the worker and agent.

Commands:

| Command | What it does |
| --- | --- |
| `nyx setup <key> [--name label] [--no-start]` | Install this commission on this machine. |
| `nyx up` / `nyx down` | Start or stop the app, tunnel and agent. |
| `nyx status` | Show local status. |
| `nyx logs [lines]` | Show the end of the app log. |
| `nyx env` / `nyx env pull` | Refresh environment variables from the site. |
| `nyx env push` | Push the host env file to the site's stored environment variables. |
| `nyx update` | Ask the site to push the latest update now. |
| `nyx restart` | Restart the app. |
| `nyx cli update` | Download and install the latest `nyx` CLI. |
| `nyx uninstall` | Stop the agent and app, remove systemd services and project files, then ask whether to remove the CLI. |
| `nyx version` / `nyx help` | Show the version or the help text. |

The agent saves the last good state from the site and keeps supervising the app and Cloudflare tunnel while the site is down or unreachable.
The commission key works as the git password too, so the CLI can clone and pull private repositories without a Discord login.
Rotate the key in the admin console under **Commissions** if it leaks.

### Systemd service hosting

Most commissions use a repository-owned systemd service design, like Niko (`niko`) and this site (`nyxen`).
A project has these files:

- `service/setup.sh`: an installer that writes the systemd unit and installs the project's custom CLI. It is safe to run again.
- `service/cli/bin/<name>`: the custom CLI. It supports `<name> service start|stop|restart|status|logs`.
- `service/<name>.service`: the systemd unit.

The commission config has these service fields:

| Field | Purpose |
| --- | --- |
| `mode` | `auto` (default), `systemd` or `command`. `auto` uses the service when `cli` or `unit` is set, or when a hosting setup script such as `service/setup.sh` exists in the checkout. |
| `setupScript` | Relative hosting setup script. Default `service/setup.sh`. |
| `cli` | Custom service CLI command, for example `niko` or `nyxen`. |
| `unit` | Systemd unit used when no CLI is set, for example `niko.service`. |
| `envFile` | Relative env file the worker reads. Config default is `.env`. In service mode, when this is `.env`, nyx uses the custom CLI template's `ENV_FILE=` path if it has one (Niko uses `src/.env`). |

In `auto` or `systemd` mode, `nyx setup` runs the hosting setup script automatically when it exists.
It passes `--no-start` when the script supports it, then starts the worker through the custom CLI or `systemctl`.
Env changes and restarts go through the same CLI, and worker logs come from journald.
The MCP tools `commission_detect_service` and `commission_configure_service` find and save these values for a repository.

## Cloudflare domains and tunnels

Set these variables on the server:

- `CLOUDFLARE_API_TOKEN`: a scoped API token with **Zone:Read**, **Zone:Edit**, **DNS:Edit** and **Account → Cloudflare Tunnel:Edit**.
- `CLOUDFLARE_ACCOUNT_ID`: the account id from the Cloudflare dashboard.

When a client connects a domain, the server adds it as a zone in this Cloudflare account and shows the client the nameservers to set.
When the zone becomes active, the server creates a tunnel named `nyx-<repoId>` with ingress to `http://localhost:<port>`, then adds a proxied `CNAME` record that points the hostname at `<tunnelId>.cfargotunnel.com`.
A running `nyx` host receives the tunnel token and hostnames on its next poll and starts `cloudflared` by itself.

## MCP server

AI agents can connect to the custom MCP server at:

```
https://mcp.nyxen.dev/mcp
```

The server uses Streamable HTTP (JSON-RPC 2.0 over `POST`).
It also accepts `POST /mcp` on the main site.

1. Open **Admin → MCP server** and create a bearer token.
2. Copy the token. It is shown once and stored only as a hash.
3. In Freebuff, open **Integrations**, add a custom MCP server, set the URL above and use the token as the bearer token.

The token is managed in the admin console, not in `.env`.

Tools cover:

- Docs: list and read the `nyx-cli`, `commissions`, `domains`, `mcp` and `git` guides.
- Git: list, create, update and remove repositories; read, write and delete files; list and create releases.
- Commissions: runtime settings, systemd service setup (`commission_configure_service`, `commission_detect_service`), environment variables, key rotation, domains, connected hosts, logs and remote commands such as update, restart, `setup_service`, `write_file`, `read_file` and `run`.
- Payments: create, list, update and delete invoices.

The MCP endpoint uses `MCP_ORIGIN` (for example `https://mcp.nyxen.dev`) and `MCP_HOSTS`.
The CLI install links use `PUBLIC_URL`, and clone URLs use `GIT_ORIGIN`.

## Server environment

See `server/.env.example` for the full list.
The main variables for these features are:

| Variable | Purpose |
| --- | --- |
| `PUBLIC_URL` | Public site base, used for CLI scripts and links. |
| `GIT_ORIGIN`, `GIT_HOSTS`, `GIT_MAX_BODY_BYTES` | Git portal base, hostnames and push/fetch body limit. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account used for commission domains and tunnels. |
| `MCP_ORIGIN`, `MCP_HOSTS` | MCP server base and hostnames. |
