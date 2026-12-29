/**
 * Built-in documentation served through MCP (`docs_list` / `docs_read`).
 *
 * Keeping the docs in code means every deployment ships the current docs
 * without extra files, and an AI agent connected to the MCP server can read
 * the exact CLI, hosting and API behaviour it needs.
 */
export interface DocEntry {
  slug: string;
  title: string;
  description: string;
  content: string;
}

const NYX_CLI = `# nyx CLI

\`nyx\` installs a commission repository on a client VM or local machine, keeps
it running, syncs environment variables, starts the Cloudflare tunnel when a
domain is connected, and lets the owner control the machine from the site or
through MCP.

## Install

    curl -fsSL https://<site>/cli/install | sh

This downloads \`/cli/nyx\` to \`/usr/local/bin/nyx\` when that folder is
writable, otherwise \`~/.local/bin/nyx\` (override the folder with
\`NYX_BIN_DIR\`). The installer adds the folder to PATH in your shell profile
when it is missing. Open a new shell after installation.

## Set up a commission

The owner creates a commission key in the admin console under Commissions
(or asks an AI agent to call \`commission_rotate_key\`). Then on the client
machine:

    nyx setup <commission-key>
    nyx setup <commission-key> --name "Client PC"
    nyx setup <commission-key> --no-start

\`setup\` registers the machine as a host, clones the repository into
\`~/nyx/<repo>\` with the key as the git password, writes the worker env file
(config default \`.env\`; in service mode, when that is \`.env\`, nyx uses the
custom CLI template's \`ENV_FILE=\` path, such as \`src/.env\`) from the
repository's environment variables, runs the install command, runs the project
hosting setup script automatically when it exists, and starts the worker plus
the background agent. The checkout directory can be changed with \`NYX_DIR=/path nyx setup ...\`.

## Systemd service projects

Most commissions use the repository's own service design. In auto or systemd
mode (see the \`systemd-service\` guide):

- If the checkout has \`service/setup.sh\` (or the configured hosting setup
  script), \`nyx setup\` runs it automatically. When the script supports
  \`--no-start\`, nyx passes it so the service starts after env and config are
  ready. The update and \`setup_service\` commands run it again.
- The worker is managed through the project custom CLI installed by the setup
  script (for example \`niko service start|stop|restart|status\` or \`nyxen
  service ...\`). If no custom CLI is configured, nyx uses \`systemctl\` with the
  configured unit.
- Worker logs come from journald through the unit.
- Env changes restart the service instead of a nohup process.

## Commands

    nyx up        Start the app/service and the remote-control agent (keeps running after logout)
    nyx down      Stop the agent, worker and tunnel
    nyx status    Show local state, hosting mode, setup script, CLI, unit and paths
    nyx logs [n]  Show the last n lines of the worker log (journald in service mode)
    nyx env [pull]  Refresh the worker env file from the site right now
    nyx env push  Push this host's env file to the site's stored env vars
    nyx update    Queue a git update + install + restart
    nyx restart   Queue an app restart
    nyx cli update  Download and install the latest nyx CLI
    nyx uninstall Stop the agent and app, remove systemd services and project files, then ask whether to remove the CLI
    nyx version   Print the CLI version
    nyx help      Usage

## Files and state

- \`~/.nyx/config\` — server URL, host token, host id, repository path.
- \`~/.nyx/remote.state\` — last good runtime settings, tunnel token and hostnames from the site.
- \`~/.nyx/agent.log\` — agent log.
- \`~/.nyx/cloudflared.log\` — tunnel log.
- \`~/nyx/<repo>\` — the checkout.
- Worker env file — default \`~/nyx/<repo>/.env\` (\`service.envFile\`). In service mode, when \`service.envFile\` is \`.env\`, nyx uses the custom CLI template's \`ENV_FILE=\` path, such as \`src/.env\`. Environment variables are written here by the agent.
- \`~/nyx/<repo>/.nyx/app.log\` — app output, uploaded to the site for host logs.

## Remote control

The agent polls \`GET /api/cli/state\` every 4 seconds (\`NYX_POLL_SECONDS\`
overrides; \`NYX_POLL_TIMEOUT\` sets the poll timeout, default 8 seconds).
The response tells it the desired app command, environment file, tunnel token
and hostnames. When the site connects a domain, the tunnel token arrives in
the next poll and the agent starts \`cloudflared\` by itself with that token,
routing the domain to the configured port on the host. If \`cloudflared\` is
missing, the agent downloads the binary into \`~/.nyx\`.

After each good poll the agent saves the state in \`~/.nyx/remote.state\`.
If the site is down, times out, or sends an incomplete reply, the agent keeps
that saved state, leaves the env file alone, keeps supervising the app, and
restarts \`cloudflared\` from the saved tunnel token if it stops. Running hosts
and tunnels do not need the site to stay up. Log uploads wait and retry when
the site is reachable again.

Queued commands the agent can run: \`update\`, \`restart\`, \`start\`, \`stop\`,
\`run\`, \`write_file\`, \`read_file\`, \`logs\`, \`tunnel\`, \`env\`,
\`setup_service\`. In service mode \`update\` also re-runs the hosting setup
script and restarts the service; \`setup_service\` runs the hosting setup script
and restarts the service on demand. \`write_file\` writes inside the checkout
only and refuses paths with \`..\` or a leading \`/\`.

## Authentication

- Commission key (\`nyxck_...\`): created per repository by the owner. Used once
  for \`nyx setup\` and for git clone/push as the password (any username).
  Rotating or revoking it does not remove already-registered hosts.
- Host token (\`nyxh_...\`): minted by \`setup\` and stored in \`~/.nyx/config\`.
  Used for every agent request. Revoke by removing the host on the site.

## Environment variables

Set them in the admin console under Commissions → Environment, or through MCP
(\`commission_set_env\`). Edit a variable inline in the admin console to change
its key, value or secret setting. The agent rewrites the worker env file on the
next poll and restarts the app or service. Values are stored on the server; the
browser only shows a
value when the owner reveals/edits it.

Run \`nyx env push\` on a host to upload its worker env file to the site. The
site replaces its stored variables with the file's values, keeping existing
variable ids and secret settings. Run \`nyx env\` or \`nyx env pull\` to do the
reverse.

## Troubleshooting

- \`nyx status\` shows whether the app, agent and tunnel are running.
- \`nyx logs\` shows app output. Host logs on the site show the same log plus
  command results.
- If the port is not 3000, set it in Commissions → Runtime settings so the
  tunnel routes to the right place (default 3000).
`;

const COMMISSIONS = `# Commission repositories

A commission repository is a GitHub repository from the owner's account that is
exposed on the git subdomain. Each one can also have hosting settings, a
commission key for the \`nyx\` CLI, environment variables, custom domains and
connected hosts.

## Git subdomain

- \`/\` — clean landing page listing public repositories.
- \`/<owner>/<repo>\` — GitHub-style repository page: Code tab with files and
  README, Releases tab, Hosting tab.
- Private repos need Discord sign-in and a grant from the admin console.
- Public repos can be read and cloned by anyone:
  \`git clone https://git.<domain>/<owner>/<repo>.git\`.
- Editing files needs write scope. CLI tokens (\`nyxgt_...\`) are created on the
  git page or in the Hosting tab for signed-in users; use the token as the git
  password.

## Runtime settings

Per repository, in admin → Commissions:

- \`runCommand\` — the shell command that starts the app (default \`npm start\`).
- \`installCommand\` — run during \`nyx setup\` and after each update (default
  \`npm install\`).
- \`port\` — local port the app listens on and the tunnel targets (default 3000).
- \`autoStart\` — start the app after setup.
- Hosting service settings (\`service\`): \`mode\` (\`auto\` by default, or
  \`command\` / \`systemd\`), \`setupScript\` (default \`service/setup.sh\`), \`cli\`
  (custom service CLI such as \`niko\` or \`nyxen\`), \`unit\` (systemd unit such
  as \`niko.service\`) and \`envFile\` (worker env file, default \`.env\`; in
  service mode with \`.env\`, nyx uses the CLI template's \`ENV_FILE=\` path
  such as \`src/.env\`). See the \`systemd-service\` guide.

## Environment variables

Keys are letters, numbers and underscores (must not start with a digit).
Values can be up to 8000 characters and may contain newlines. The CLI agent
receives them with its host token, writes a shell-safe env file (the worker env
file, \`.env\` by default), and restarts the app or service when they change.
Edit any variable in the admin console to change its key, value or secret
setting. Marking a variable secret only hides it in list
views; it is still delivered to the host.

Run \`nyx env push\` on a host to replace the site's stored variables with the
host's worker env file. \`nyx env\` or \`nyx env pull\` refreshes the host from
the site instead.

## Commission keys

Generated per repository in admin → Commissions → Setup key, or through MCP
\`commission_rotate_key\`. A key works for one repository only and can be used
on any number of client machines.

## Hosts

Every \`nyx setup\` creates a host record: name, hostname, platform, token hint,
port, app status, tunnel status, last seen, and the last 400 log lines. A host
is online when it polled in the last 45 seconds. Commands queued from the site
or MCP are delivered on the host's next poll and their output is saved.
`;

const SERVICE_HOSTING = `# Systemd service hosting

Most commissions use a repository-owned systemd service design, like Niko
(\`niko\`) and this site (\`nyxen\`). The repository contains:

- \`service/setup.sh\` — a safe-to-re-run installer that writes the systemd
  unit and installs the custom CLI. It often accepts \`--no-start\`.
- \`service/cli/bin/<name>\` — the custom CLI template, rendered and installed
  by the setup script. It supports \`<name> service start|stop|restart|status|logs\`.
- \`service/<name>.service\` — the systemd unit template.

The commission config stores this as:

- \`service.mode\` — \`auto\` (default), \`systemd\` or \`command\`. This is the
  stored commission default; \`commission_configure_service\` defaults its
  \`hostingMode\` argument to \`systemd\`.
  - \`auto\`: use service mode when the checkout has a hosting setup script
    such as \`service/setup.sh\`, or when \`service.cli\` or \`service.unit\` is
    set; otherwise use the nohup command runner.
  - \`systemd\`: force service mode.
  - \`command\`: force the legacy nohup \`runCommand\` runner.
- \`service.setupScript\` — relative hosting setup script (default
  \`service/setup.sh\`; empty searches \`service/setup.sh\`, \`hosting/setup.sh\`,
  \`deploy/setup.sh\` and similar paths).
- \`service.cli\` — custom CLI command, e.g. \`niko\` or \`nyxen\`.
- \`service.unit\` — systemd unit used when no CLI is set, e.g. \`niko.service\`.
- \`service.envFile\` — repo-relative env file the worker reads. The config
  default is \`.env\`. In service mode, when this is \`.env\`, nyx uses the
  custom CLI template's \`ENV_FILE=\` path if present (Niko uses \`src/.env\`).
  \`commission_detect_service\` reads that line too.

## What nyx setup does

1. Clones the repo and writes the environment file to the active worker env
   file (\`service.envFile\`, or the CLI template's \`ENV_FILE=\` path when
   \`service.envFile\` is \`.env\` in service mode).
2. Runs \`installCommand\`.
3. In auto or systemd mode, runs the hosting setup script automatically when
   it exists. It passes \`--no-start\` when the script supports it so the worker
   starts only after env and config are ready.
4. Starts the remote-control agent. The agent manages the worker through the
   custom CLI (\`<cli> service start|stop|restart|status\`) or \`systemctl\` with
   the configured unit. Logs are read from journald and uploaded to the site.

On update (\`nyx update\`, \`host_push_update\` or host command \`update\`) the
agent fetches the default branch, runs \`installCommand\`, re-runs the hosting
setup script when present, and restarts the service. Host command
\`setup_service\` runs the setup script and restarts the service on demand.

## Configure through MCP

1. \`commission_detect_service\` with \`repoId\` inspects the repository and
   returns the setup script, CLI, unit and env file it found.
2. \`commission_configure_service\` with \`repoId\` (and optional
   \`hostingMode\`, \`serviceSetupScript\`, \`serviceCli\`, \`serviceUnit\`,
   \`envFile\`, \`port\`, \`installCommand\`, \`runCommand\`) saves the service
   config. It defaults its \`hostingMode\` argument to \`systemd\` (the stored
   commission default is \`auto\`) and fills missing fields from detection. Set
   \`detect=false\` to use only the values you pass.
3. \`commission_rotate_key\`, then run \`nyx setup <key>\` on the client host.
4. \`host_list\` / \`host_logs\` / \`host_push_update\` / \`host_command\` manage
   the running host. Use \`host_command\` with \`type=setup_service\` after
   changing the service setup script.

\`commission_update\` also accepts the same flat service fields
(\`hostingMode\`, \`serviceSetupScript\`, \`serviceCli\`, \`serviceUnit\`,
\`envFile\`). Switching \`hostingMode\` to \`systemd\` through it auto-detects the
CLI and unit when they are not passed.

## Notes

- \`nyx setup --no-start\` runs the setup script with \`--no-start\` when possible
  and leaves the service stopped.
- System-level units may need sudo for start/stop/restart. Both project CLIs and
  the setup script handle their own sudo prompt; the background agent uses
  non-interactive \`sudo -n\` so it never hangs waiting for a password.
- The tunnel still runs as the nyx-managed \`cloudflared\` process and routes to
  the configured port, independent of the worker service.
`;

const DOMAINS = `# Custom domains and Cloudflare tunnels

For projects that use a Cloudflare tunnel, a client can connect their own
domain and the site sets up everything after their nameservers are pointed at
Cloudflare.

## Prerequisites on the server

The site owner sets these environment variables on the server:

- \`CLOUDFLARE_API_TOKEN\` — token with Zone:Read, Zone:Edit, DNS:Edit and
  Account → Cloudflare Tunnel:Edit.
- \`CLOUDFLARE_ACCOUNT_ID\` — the account that owns the zones and tunnels.

## Client flow (git subdomain → Hosting tab)

1. Sign in with Discord and open the repo's Hosting tab (write access is
   required to connect a domain).
2. Enter the domain (e.g. \`example.com\`) and an optional subdomain label
   (e.g. \`app\`, which makes \`app.example.com\`; leave empty for the root).
3. The server adds the domain as a zone in the owner's Cloudflare account and
   shows the two Cloudflare nameservers.
4. At the registrar, the client changes the domain's nameservers to those two
   values. This step cannot be automated by the site.
5. Back on the Hosting tab, press "Check nameservers". Once Cloudflare reports
   the zone as active, the server:
   - creates (or reuses) the tunnel named \`nyx-<repoId>\`;
   - writes ingress rules for every active hostname to
     \`http://localhost:<port>\`;
   - creates a proxied CNAME from the hostname to
     \`<tunnelId>.cfargotunnel.com\`;
   - stores the tunnel token and hostnames in the commission config.
6. Running \`nyx\` agents pick up the tunnel token and hostnames on their next
   poll and start \`cloudflared tunnel run --token ...\` on their own. Existing
   hosts therefore get the tunnel without manual changes.

## Removing a domain

Removing a domain deletes its DNS record, removes it from tunnel ingress and
from the commission config. The tunnel itself is kept for the repository.

## MCP tools

- \`cloudflare_status\` — check the account connection.
- \`domain_setup\` — start or finish the setup for a domain.
- \`domain_status\` — refresh pending domains and list them with hosts.
- \`domain_remove\` — remove a connected domain.

## Limits and notes

- The token's account must be the account in \`CLOUDFLARE_ACCOUNT_ID\`.
- A non-CNAME DNS record at the same hostname blocks setup; remove it in
  Cloudflare first.
- Apex domains work through Cloudflare's CNAME flattening.
- If the app runs on another port, change the repository's port setting so the
  tunnel ingress points at the right local port.
`;

const MCP_DOC = `# MCP server

The site exposes a custom Model Context Protocol server on the \`mcp\`
subdomain (and at \`/mcp\` on every host). Connect it in Freebuff under
Integrations with the bearer token from admin → MCP server.

## Endpoint and authentication

- URL: \`https://mcp.<domain>/mcp\` (or \`https://<site>/mcp\`).
- Transport: Streamable HTTP, JSON-RPC 2.0 over POST.
- Header: \`Authorization: Bearer <token>\`.
- The token is managed in admin → MCP server: create, reveal once, rotate or
  revoke. Rotating invalidates the old token immediately.
- Supported methods: \`initialize\`, \`notifications/initialized\`, \`ping\`,
  \`tools/list\`, \`tools/call\`.

## Tool groups

- Docs: \`docs_list\`, \`docs_read\`.
- Repositories: \`git_list_repos\`, \`git_create_repo\`, \`git_update_repo\`,
  \`git_remove_repo\`, \`git_list_files\`, \`git_read_file\`,
  \`git_write_file\`, \`git_delete_file\`, \`git_list_releases\`,
  \`git_create_release\`.
- Commissions: \`commission_get\`, \`commission_update\`,
  \`commission_set_env\`, \`commission_delete_env\`,
  \`commission_rotate_key\`.
- Hosts and CLI: \`host_list\`, \`host_logs\`, \`host_command\`,
  \`host_command_status\`, \`host_push_update\`.
- Service hosting: \`commission_configure_service\`,
  \`commission_detect_service\`.
- Hosting: \`cloudflare_status\`, \`domain_setup\`, \`domain_status\`,
  \`domain_remove\`.
- Invoices: \`invoice_list\`, \`invoice_create\`, \`invoice_update\`,
  \`invoice_delete\`, \`invoice_checkout\`.

## Typical agent workflow

1. \`docs_list\` then \`docs_read\` the relevant guide (commissions, domains, CLI).
2. \`git_list_repos\` or \`git_create_repo\` to find or create a commission repo.
3. \`commission_update\` and \`commission_set_env\` to configure the runtime.
   For systemd service projects, call \`commission_configure_service\` so the
   hosting setup script and custom CLI are detected and wired up.
4. \`commission_rotate_key\` and give the key to the client for \`nyx setup\`.
5. \`host_list\`, \`host_logs\`, \`host_push_update\` to manage running hosts.
6. \`domain_setup\` to connect a client's domain through Cloudflare.
7. \`invoice_create\` / \`invoice_update\` to bill the client.

## Host commands

\`host_command\` accepts \`type\` one of \`update\`, \`restart\`, \`start\`, \`stop\`,
\`run\` (with \`command\`), \`write_file\` (with \`path\` and \`content\`),
\`read_file\` (with \`path\`), \`logs\`, \`tunnel\`, \`env\`, \`setup_service\`.
Leave \`hostId\` empty to target every host of the repository. The command's
output is saved and can be read with \`host_command_status\`.
`;

const GIT_DOC = `# Git subdomain

The \`git\` subdomain hosts public repositories and the commission portal.

## Landing page

\`/\` lists the public repositories as cards with name, description, branch and
visibility. Unlisted repositories are readable by anyone with the link, but
they do not appear in the list unless you own them or have a grant. Signed-in
users also see private repositories they have access to. Sign in with Discord
is only needed for private repos, editing and hosting.

## Repository page

\`/<owner>/<repo>\` uses a GitHub-style layout:

- **Code** — file tree, file viewer with Preview/Code toggle for Markdown,
  SVG and HTML, editor for write access, README rendered below the tree,
  About sidebar with clone URL and CLI token.
- **Releases** — GitHub releases for the repository (tag, name, date,
  prerelease badge, notes).
- **Hosting** — custom domain setup, connected hosts and CLI setup steps for
  the commission.

## Clone URLs

- Public and unlisted: \`git clone https://git.<domain>/<owner>/<repo>.git\`
- Private: same URL; use any username and the CLI token, or a commission key,
  as the password.
- Pushes require write scope with a CLI token or commission key.

## API summary

- \`GET /api/git/session\`, \`GET /api/git/login\`, \`POST /api/git/logout\`.
- \`GET /api/git/repos\`, \`GET /api/git/repo?repo=owner/name\` (works for
  unlisted repos), \`GET /api/git/repos/:id/tree\`,
  \`GET /api/git/repos/:id/file\`, \`GET /api/git/repos/:id/raw\`,
  \`GET /api/git/repos/:id/readme\`, \`GET /api/git/repos/:id/releases\`.
- \`PUT /api/git/repos/:id/file\`, \`POST /api/git/repos/:id/create\`,
  \`POST /api/git/repos/:id/rename\`, \`DELETE /api/git/repos/:id/entry\`.
- \`GET /api/git/repos/:id/hosting\`, \`POST /api/git/repos/:id/domain\`,
  \`DELETE /api/git/repos/:id/domain/:domainId\`,
  \`POST /api/git/repos/:id/commands\`.
- Smart HTTP: \`/<owner>/<repo>/info/refs\`, \`git-upload-pack\`,
  \`git-receive-pack\` on the git host.
`;

const DOCS: DocEntry[] = [
  {
    slug: 'nyx-cli',
    title: 'nyx CLI',
    description: 'Install, set up and control a commission host with nyx.',
    content: NYX_CLI,
  },
  {
    slug: 'commissions',
    title: 'Commission repositories',
    description: 'Repo settings, env vars, commission keys and hosts.',
    content: COMMISSIONS,
  },
  {
    slug: 'systemd-service',
    title: 'Systemd service hosting',
    description:
      'Hosting setup script, custom service CLI, systemd units and MCP configuration.',
    content: SERVICE_HOSTING,
  },
  {
    slug: 'domains',
    title: 'Custom domains and Cloudflare tunnels',
    description: 'Nameserver steps, automatic tunnel setup and DNS.',
    content: DOMAINS,
  },
  {
    slug: 'mcp',
    title: 'MCP server',
    description: 'Endpoint, authentication and every MCP tool.',
    content: MCP_DOC,
  },
  {
    slug: 'git',
    title: 'Git subdomain',
    description: 'Landing page, repository pages, API and clone URLs.',
    content: GIT_DOC,
  },
];

export function listDocs(): Array<Omit<DocEntry, 'content'>> {
  return DOCS.map(({ slug, title, description }) => ({
    slug,
    title,
    description,
  }));
}

export function readDoc(slug: string): DocEntry | null {
  return DOCS.find((doc) => doc.slug === slug) ?? null;
}
