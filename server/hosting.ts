/**
 * Custom domain setup for commission repositories.
 *
 * A client types their own domain; the server adds the zone to the owner's
 * Cloudflare account, returns the nameservers the client must set at their
 * registrar, and once Cloudflare marks the zone active it creates (or reuses)
 * the repo's tunnel, points the hostname at it with a proxied CNAME, and saves
 * everything to the commission config. Running `nyx` agents read the tunnel
 * token from their poll response and start `cloudflared` on their own, so an
 * active host is routed to its local port without any manual change.
 */
import { randomBytes } from 'node:crypto';
import type { Config } from './config.ts';
import {
  cloudflareConfigured,
  configureTunnel,
  deleteDnsRecord,
  ensureDnsRecord,
  ensureTunnel,
  ensureZoneForDomain,
  refreshZone,
  type CloudflareZone,
} from './cloudflare.ts';
import {
  commissionConfigFor,
  commissionDomains,
  hostView,
  readCommissionData,
  type CommissionDomain,
  type CommissionConfig,
} from './commissions.ts';
import type { GitRepo } from './git.ts';
import { HttpError } from './http/response.ts';

const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

export interface DomainInput {
  domain: string;
  subdomain?: string;
}

export function normalizeDomainInput(input: Record<string, unknown>): {
  domain: string;
  subdomain: string;
  hostname: string;
} {
  const rawDomain = typeof input.domain === 'string' ? input.domain.trim() : '';
  const domain = rawDomain
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
  if (!domain || domain.length > 253 || !DOMAIN_PATTERN.test(domain)) {
    throw new HttpError(400, 'Enter a domain like example.com');
  }
  const rawSub =
    typeof input.subdomain === 'string'
      ? input.subdomain.trim().toLowerCase()
      : '';
  const subdomain = rawSub.replace(/\.+$/, '');
  if (subdomain && (subdomain.length > 63 || !LABEL_PATTERN.test(subdomain))) {
    throw new HttpError(
      400,
      'Use one subdomain label like app or www, or leave it empty for the root domain',
    );
  }
  const hostname = subdomain ? `${subdomain}.${domain}` : domain;
  if (hostname.length > 253) {
    throw new HttpError(400, 'That hostname is too long');
  }
  return { domain, subdomain, hostname };
}

function servicePort(config: CommissionConfig): number {
  return config.port > 0 ? config.port : 3000;
}

async function completeActiveDomain(
  config: Config,
  repoId: string,
  domain: { domain: string; subdomain: string; hostname: string },
  zone: CloudflareZone,
): Promise<{ config: CommissionConfig; domain: CommissionDomain }> {
  const current = await commissionConfigFor(config, repoId);
  let tunnel = current.tunnel;
  if (!tunnel) {
    const created = await ensureTunnel(repoId);
    tunnel = {
      tunnelId: created.tunnelId,
      tunnelName: created.tunnelName,
      token: created.token,
      createdAt: new Date().toISOString(),
    };
  }
  const port = servicePort(current);

  // Every active hostname goes into the tunnel ingress, the new one last.
  const hostnames = new Map<string, string>();
  for (const entry of current.domains) {
    if (entry.status === 'active' && entry.tunnelId === tunnel.tunnelId) {
      hostnames.set(entry.hostname, `http://localhost:${port}`);
    }
  }
  hostnames.set(domain.hostname, `http://localhost:${port}`);
  await configureTunnel(
    tunnel.tunnelId,
    [...hostnames.entries()].map(([hostname, service]) => ({
      hostname,
      service,
    })),
  );
  const dnsRecordId = await ensureDnsRecord(
    zone.id,
    domain.hostname,
    tunnel.tunnelId,
  );

  const existing = current.domains.find(
    (entry) => entry.hostname === domain.hostname,
  );
  const entry: CommissionDomain = {
    id: existing?.id ?? `dom_${randomBytes(4).toString('hex')}`,
    domain: domain.domain,
    subdomain: domain.subdomain,
    hostname: domain.hostname,
    zoneId: zone.id,
    status: 'active',
    nameservers: zone.nameServers,
    tunnelId: tunnel.tunnelId,
    dnsRecordId,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    error: '',
  };
  const updated = await saveDomain(config, repoId, entry, tunnel);
  return { config: updated, domain: entry };
}

async function saveDomain(
  config: Config,
  repoId: string,
  entry: CommissionDomain,
  tunnel: CommissionConfig['tunnel'],
): Promise<CommissionConfig> {
  return commissionDomains(config, repoId, (current) => ({
    ...current,
    tunnel,
    domains: current.domains.some((item) => item.id === entry.id)
      ? current.domains.map((item) => (item.id === entry.id ? entry : item))
      : [
          ...current.domains.filter((item) => item.hostname !== entry.hostname),
          entry,
        ],
  }));
}

export interface DomainSetupResult {
  pending: boolean;
  domain: CommissionDomain;
  nameservers: string[];
  message: string;
}

/**
 * Start or finish connecting a custom domain. The first call adds the zone
 * and returns pending nameservers; once the client has pointed their domain at
 * those nameservers, a repeat call sees the active zone and wires the tunnel.
 */
export async function setupDomain(
  config: Config,
  repo: GitRepo,
  input: Record<string, unknown>,
): Promise<DomainSetupResult> {
  const parsed = normalizeDomainInput(input);
  if (!cloudflareConfigured()) {
    throw new HttpError(
      503,
      'Cloudflare is not connected yet. The site owner must set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.',
    );
  }
  const cfg = await commissionConfigFor(config, repo.id);
  const conflict = cfg.domains.find(
    (entry) =>
      entry.hostname === parsed.hostname &&
      entry.subdomain !== parsed.subdomain &&
      entry.status === 'active',
  );
  if (conflict) {
    throw new HttpError(
      409,
      `${parsed.hostname} is already connected to this repository`,
    );
  }

  const zone = await ensureZoneForDomain(parsed.domain);
  if (zone.status !== 'active') {
    const pending: CommissionDomain = {
      id:
        cfg.domains.find((entry) => entry.hostname === parsed.hostname)?.id ??
        `dom_${randomBytes(4).toString('hex')}`,
      domain: parsed.domain,
      subdomain: parsed.subdomain,
      hostname: parsed.hostname,
      zoneId: zone.id,
      status: 'pending-ns',
      nameservers: zone.nameServers,
      tunnelId: cfg.tunnel?.tunnelId ?? '',
      dnsRecordId: '',
      createdAt: new Date().toISOString(),
      error: '',
    };
    await saveDomain(config, repo.id, pending, cfg.tunnel);
    return {
      pending: true,
      domain: pending,
      nameservers: zone.nameServers,
      message: `Point ${parsed.domain} at the Cloudflare nameservers below. This page checks again when you come back.`,
    };
  }

  const completed = await completeActiveDomain(config, repo.id, parsed, zone);
  const host = cfg.tunnel
    ? ''
    : ' The running host picks up the tunnel automatically.';
  return {
    pending: false,
    domain: completed.domain,
    nameservers: zone.nameServers,
    message: `${parsed.hostname} is connected through the Cloudflare tunnel.${host}`,
  };
}

/** Re-check pending domains and finish any whose zone became active. */
export async function refreshDomains(
  config: Config,
  repoId: string,
): Promise<CommissionConfig> {
  const cfg = await commissionConfigFor(config, repoId);
  if (!cloudflareConfigured()) return cfg;
  let updated = cfg;
  for (const entry of cfg.domains) {
    if (entry.status !== 'pending-ns') continue;
    try {
      const zone = await refreshZone(entry.zoneId);
      if (zone.status === 'active') {
        const result = await completeActiveDomain(
          config,
          repoId,
          {
            domain: entry.domain,
            subdomain: entry.subdomain,
            hostname: entry.hostname,
          },
          zone,
        );
        updated = result.config;
      } else if (zone.nameServers.join(',') !== entry.nameservers.join(',')) {
        updated = await saveDomain(
          config,
          repoId,
          { ...entry, nameservers: zone.nameServers },
          updated.tunnel,
        );
      }
    } catch {
      // Keep the pending entry: Cloudflare may be slow or the zone may already
      // have been removed by the owner; the next refresh tries again.
    }
  }
  return updated;
}

export async function removeDomain(
  config: Config,
  repoId: string,
  domainId: string,
): Promise<CommissionConfig> {
  const cfg = await commissionConfigFor(config, repoId);
  const entry = cfg.domains.find((item) => item.id === domainId);
  if (!entry) throw new HttpError(404, 'Domain not found');
  if (cloudflareConfigured() && entry.dnsRecordId && entry.zoneId) {
    await deleteDnsRecord(entry.zoneId, entry.dnsRecordId);
  }
  const remaining = cfg.domains.filter((item) => item.id !== domainId);
  if (cloudflareConfigured() && cfg.tunnel && entry.status === 'active') {
    const port = servicePort(cfg);
    try {
      await configureTunnel(
        cfg.tunnel.tunnelId,
        remaining
          .filter((item) => item.status === 'active')
          .map((item) => ({
            hostname: item.hostname,
            service: `http://localhost:${port}`,
          })),
      );
    } catch {
      // The DNS record is gone; an ingress cleanup failure should not block it.
    }
  }
  return commissionDomains(config, repoId, (current) => ({
    ...current,
    domains: current.domains.filter((item) => item.id !== domainId),
  }));
}

/** Re-point every active hostname at the configured local port. */
export async function syncTunnelIngress(
  config: Config,
  repoId: string,
): Promise<void> {
  if (!cloudflareConfigured()) return;
  const cfg = await commissionConfigFor(config, repoId);
  if (!cfg.tunnel) return;
  const active = cfg.domains.filter((entry) => entry.status === 'active');
  if (active.length === 0) return;
  const port = servicePort(cfg);
  await configureTunnel(
    cfg.tunnel.tunnelId,
    active.map((entry) => ({
      hostname: entry.hostname,
      service: `http://localhost:${port}`,
    })),
  );
}

/** Domain view for the browser: no tunnel tokens or DNS ids. */
export function domainView(entry: CommissionDomain) {
  return {
    id: entry.id,
    domain: entry.domain,
    subdomain: entry.subdomain,
    hostname: entry.hostname,
    status: entry.status,
    nameservers: entry.nameservers,
    createdAt: entry.createdAt,
    error: entry.error,
  };
}

export function tunnelView(cfg: CommissionConfig) {
  return {
    configured: Boolean(cfg.tunnel),
    hostnames: cfg.domains
      .filter((entry) => entry.status === 'active')
      .map((entry) => entry.hostname),
  };
}

/** Host log access helper used by the admin routes and MCP. */
export async function hostLogs(
  config: Config,
  repoId: string,
  hostId: string,
): Promise<{
  host: ReturnType<typeof hostView>;
  logs: Array<{ at: string; line: string }>;
} | null> {
  const data = await readCommissionData(config);
  const host = data.hosts.find(
    (entry) => entry.repoId === repoId && entry.id === hostId,
  );
  if (!host) return null;
  return { host: hostView(host), logs: host.logs };
}
