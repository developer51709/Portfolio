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

This downloads \`/cli/nyx\` to \`~/.local/bin/nyx\` (override the folder with
\`NYX_BIN_DIR\`). Add it to your PATH if the installer says so.

## Set up a commission

The owner creates a commission key in the admin console under Commissions
(or asks an AI agent to call \`commission_rotate_key\`). Then on the client
machine:

    nyx setup <commission-key>
    nyx setup <commission-key> --name "Client PC"
    nyx setup <commission-key> --no-start

\`setup\` registers the machine as a host, clones the repository into
\`~/nyx/<repo>\` with the key as the git password, writes \`.env\` from the
repository's environment variables, runs the install command, and starts the
app plus the background agent. The checkout directory can be changed with
\`NYX_DIR=/path nyx setup ...\`.

## Commands

    nyx up        Start the app and the remote-control agent (keeps running after logout)
    nyx down      Stop the agent, app and tunnel
    nyx status    Show local service state and paths
    nyx logs [n]  Show the last n lines of the app log
    nyx env       Refresh .env from the site right now
    nyx update    Queue a git update + install + restart
    nyx restart   Queue an app restart
    nyx version   Print the CLI version
    nyx help      Usage

## Files and state

- \`~/.nyx/config\` — server URL, host token, host id, repository path.
- \`~/.nyx/agent.log\` — agent log.
- \`~/.nyx/cloudflared.log\` — tunnel log.
- \`~/nyx/<repo>\` — the checkout.
- \`~/nyx/<repo>/.env\` — environment variables written by the agent.
- \`~/nyx/<repo>/.nyx/app.log\` — app output, uploaded to the site for host logs.

## Remote control

The agent polls \`GET /api/cli/state\` every 4 seconds (\`NYX_POLL_SECONDS\`
overrides). The response tells it the desired app command, environment file,
tunnel token and hostnames. When the site connects a domain, the tunnel token
arrives in the next poll and the agent starts \`cloudflared\` by itself with
that token, routing the domain to the configured port on the host. If
\`cloudflared\` is missing, the agent downloads the binary into \`~/.nyx\`.

Queued commands the agent can run: \`update\`, \`restart\`, \`start\`, \`stop\`,
\`run\`, \`write_file\`, \`read_file\`, \`logs\`, \`tunnel\`, \`env\`.

\`update\` fetches the default branch, resets to it, runs the install command
again, and restarts the app. \`write_file\` writes inside the checkout only and
refuses paths with \`..\` or a leading \`/\`.

## Authentication

- Commission key (\`nyxck_...\`): created per repository by the owner. Used once
  for \`nyx setup\` and for git clone/push as the password (any username).
  Rotating or revoking it does not remove already-registered hosts.
- Host token (\`nyxh_...\`): minted by \`setup\` and stored in \`~/.nyx/config\`.
  Used for every agent request. Revoke by removing the host on the site.

## Environment variables

Set them in the admin console under Commissions → Environment, or through MCP
(\`commission_set_env\`). The agent rewrites \`.env\` on the next poll and
restarts the app. Values are stored on the server; the browser only shows a
value when the owner reveals/edits it.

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

## Environment variables

Keys are letters, numbers and underscores (must not start with a digit).
Values can be up to 8000 characters and may contain newlines. The CLI agent
receives them with its host token, writes a shell-safe \`.env\`, and restarts
the app when they change. Marking a variable secret only hides it in list
views; it is still delivered to the host.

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
- Hosting: \`cloudflare_status\`, \`domain_setup\`, \`domain_status\`,
  \`domain_remove\`.
- Invoices: \`invoice_list\`, \`invoice_create\`, \`invoice_update\`,
  \`invoice_delete\`, \`invoice_checkout\`.

## Typical agent workflow

1. \`docs_list\` then \`docs_read\` the relevant guide (commissions, domains, CLI).
2. \`git_list_repos\` or \`git_create_repo\` to find or create a commission repo.
3. \`commission_update\` and \`commission_set_env\` to configure the runtime.
4. \`commission_rotate_key\` and give the key to the client for \`nyx setup\`.
5. \`host_list\`, \`host_logs\`, \`host_push_update\` to manage running hosts.
6. \`domain_setup\` to connect a client's domain through Cloudflare.
7. \`invoice_create\` / \`invoice_update\` to bill the client.

## Host commands

\`host_command\` accepts \`type\` one of \`update\`, \`restart\`, \`start\`, \`stop\`,
\`run\` (with \`command\`), \`write_file\` (with \`path\` and \`content\`),
\`read_file\` (with \`path\`), \`logs\`, \`tunnel\`, \`env\`. Leave \`hostId\` empty
to target every host of the repository. The command's output is saved and can
be read with \`host_command_status\`.
`;

const GIT_DOC = `# Git subdomain

The \`git\` subdomain hosts public repositories and the commission portal.

## Landing page

\`/\` lists the public repositories as cards with name, description, branch and
visibility. Signed-in users also see private repositories they have access to.
Sign in with Discord is only needed for private repos, editing and hosting.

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

- Public: \`git clone https://git.<domain>/<owner>/<repo>.git\`
- Private: same URL; use any username and the CLI token, or a commission key,
  as the password.
- Pushes require write scope with a CLI token or commission key.

## API summary

- \`GET /api/git/session\`, \`GET /api/git/login\`, \`POST /api/git/logout\`.
- \`GET /api/git/repos\`, \`GET /api/git/repos/:id/tree\`,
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
