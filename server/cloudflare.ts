/**
 * Cloudflare account integration: zones (client domains), remotely-managed
 * tunnels, tunnel ingress rules and DNS records.
 *
 * The owner's API token and account id come from the server environment:
 *   CLOUDFLARE_API_TOKEN  — a scoped API token with Zone:Edit, Zone:Read,
 *                           Account:Cloudflare Tunnel:Edit and DNS:Edit.
 *   CLOUDFLARE_ACCOUNT_ID — the account that owns the tunnels.
 * Nothing here is exposed to the browser; the server calls Cloudflare for the
 * domain setup flow and only returns the nameservers and status.
 */
import type { Config } from './config.ts';
import { HttpError } from './http/response.ts';

const CF_API = 'https://api.cloudflare.com/client/v4';

export function cloudflareToken(): string {
  return process.env.CLOUDFLARE_API_TOKEN?.trim() ?? '';
}

export function cloudflareAccountId(): string {
  return process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
}

export function cloudflareConfigured(): boolean {
  return Boolean(cloudflareToken() && cloudflareAccountId());
}

interface CfEnvelope<T> {
  success?: boolean;
  result?: T;
  errors?: Array<{ code?: number; message?: string }>;
  result_info?: { page?: number; total_pages?: number };
}

async function cfFetch(
  path: string,
  init: RequestInit = {},
): Promise<CfEnvelope<unknown>> {
  const token = cloudflareToken();
  if (!token)
    throw new HttpError(503, 'CLOUDFLARE_API_TOKEN is not configured');
  let response: Response;
  try {
    response = await fetch(`${CF_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: init.signal ?? AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new HttpError(
      502,
      `Could not reach Cloudflare: ${(error as Error).message}`,
    );
  }
  const body = (await response
    .json()
    .catch(() => null)) as CfEnvelope<unknown> | null;
  if (!response.ok || !body?.success) {
    const message =
      body?.errors
        ?.map((entry) => entry.message)
        .filter(Boolean)
        .join('; ') || `Cloudflare answered ${response.status}`;
    throw new HttpError(response.status === 401 ? 502 : 502, message);
  }
  return body ?? {};
}

async function cfJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ result: T; info?: { page?: number; total_pages?: number } }> {
  const body = await cfFetch(path, init);
  return {
    result: body.result as T,
    info: body.result_info,
  };
}

export interface CloudflareStatus {
  configured: boolean;
  accountId: string;
  valid: boolean;
  error: string;
}

export async function cloudflareStatus(): Promise<CloudflareStatus> {
  if (!cloudflareConfigured()) {
    return {
      configured: false,
      accountId: '',
      valid: false,
      error:
        'Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID on the server.',
    };
  }
  try {
    await cfJson('/user/tokens/verify');
    return {
      configured: true,
      accountId: cloudflareAccountId(),
      valid: true,
      error: '',
    };
  } catch (error) {
    return {
      configured: true,
      accountId: cloudflareAccountId(),
      valid: false,
      error:
        error instanceof Error
          ? error.message
          : 'Cloudflare token check failed',
    };
  }
}

export interface CloudflareZone {
  id: string;
  name: string;
  status: string;
  nameServers: string[];
}

interface ZonePayload {
  id?: string;
  name?: string;
  status?: string;
  name_servers?: string[];
}

function zoneFrom(payload: ZonePayload): CloudflareZone {
  if (!payload?.id || !payload.name) {
    throw new HttpError(502, 'Cloudflare returned an incomplete zone');
  }
  return {
    id: payload.id,
    name: payload.name.toLowerCase(),
    status: payload.status ?? 'pending',
    nameServers: Array.isArray(payload.name_servers)
      ? payload.name_servers
      : [],
  };
}

export async function refreshZone(zoneId: string): Promise<CloudflareZone> {
  const { result } = await cfJson<ZonePayload>(
    `/zones/${encodeURIComponent(zoneId)}`,
  );
  return zoneFrom(result);
}

/**
 * Find the client's domain in the owner's Cloudflare account, or add it so
 * Cloudflare gives us the nameservers the client must set at their registrar.
 */
export async function ensureZoneForDomain(
  domain: string,
): Promise<CloudflareZone> {
  if (!cloudflareConfigured()) {
    throw new HttpError(
      503,
      'Cloudflare is not configured. Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID on the server.',
    );
  }
  const { result: list } = await cfJson<ZonePayload[]>(
    `/zones?name=${encodeURIComponent(domain)}&per_page=5`,
  );
  const existing = (list ?? []).find(
    (zone) => zone.name?.toLowerCase() === domain.toLowerCase(),
  );
  if (existing?.id) return refreshZone(existing.id);

  const { result: created } = await cfJson<ZonePayload>('/zones', {
    method: 'POST',
    body: JSON.stringify({
      name: domain,
      account: { id: cloudflareAccountId() },
      type: 'full',
    }),
  });
  return zoneFrom(created);
}

export interface CloudflareTunnel {
  tunnelId: string;
  tunnelName: string;
  token: string;
}

interface TunnelPayload {
  id?: string;
  name?: string;
  token?: string;
  deleted_at?: string | null;
}

export async function tunnelToken(tunnelId: string): Promise<string> {
  const { result } = await cfJson<string | { token?: string }>(
    `/accounts/${encodeURIComponent(cloudflareAccountId())}/cfd_tunnel/${encodeURIComponent(tunnelId)}/token`,
  );
  const token = typeof result === 'string' ? result : (result?.token ?? '');
  if (!token) throw new HttpError(502, 'Cloudflare returned no tunnel token');
  return token;
}

/** Find or create the one tunnel that serves a commission repository. */
export async function ensureTunnel(repoId: string): Promise<CloudflareTunnel> {
  if (!cloudflareConfigured()) {
    throw new HttpError(503, 'Cloudflare is not configured');
  }
  const account = encodeURIComponent(cloudflareAccountId());
  const tunnelName = `nyx-${repoId}`.slice(0, 60);
  const { result: list } = await cfJson<TunnelPayload[]>(
    `/accounts/${account}/cfd_tunnel?name=${encodeURIComponent(tunnelName)}&is_deleted=false`,
  );
  const existing = (list ?? []).find(
    (tunnel) => tunnel.name === tunnelName && !tunnel.deleted_at,
  );
  if (existing?.id) {
    const token = existing.token || (await tunnelToken(existing.id));
    return { tunnelId: existing.id, tunnelName, token };
  }
  const { result: created } = await cfJson<TunnelPayload>(
    `/accounts/${account}/cfd_tunnel`,
    {
      method: 'POST',
      body: JSON.stringify({ name: tunnelName, config_src: 'cloudflare' }),
    },
  );
  if (!created?.id) {
    throw new HttpError(502, 'Cloudflare did not return the new tunnel');
  }
  const token = created.token || (await tunnelToken(created.id));
  return { tunnelId: created.id, tunnelName, token };
}

/** Replace the tunnel's ingress rules with the given hostnames. */
export async function configureTunnel(
  tunnelId: string,
  routes: Array<{ hostname: string; service: string }>,
): Promise<void> {
  const account = encodeURIComponent(cloudflareAccountId());
  const ingress = [
    ...routes.map((route) => ({
      hostname: route.hostname,
      service: route.service,
    })),
    { service: 'http_status:404' },
  ];
  await cfJson(
    `/accounts/${account}/cfd_tunnel/${encodeURIComponent(tunnelId)}/configurations`,
    {
      method: 'PUT',
      body: JSON.stringify({ config: { ingress } }),
    },
  );
}

interface DnsRecordPayload {
  id?: string;
  type?: string;
  name?: string;
  content?: string;
}

/** Point a hostname at the tunnel with a proxied CNAME. */
export async function ensureDnsRecord(
  zoneId: string,
  hostname: string,
  tunnelId: string,
): Promise<string> {
  const target = `${tunnelId}.cfargotunnel.com`;
  const zone = encodeURIComponent(zoneId);
  const { result: list } = await cfJson<DnsRecordPayload[]>(
    `/zones/${zone}/dns_records?name=${encodeURIComponent(hostname)}&per_page=10`,
  );
  const existing = (list ?? []).find(
    (record) => record.name?.toLowerCase() === hostname.toLowerCase(),
  );
  if (existing?.id) {
    if (
      existing.type === 'CNAME' &&
      existing.content?.toLowerCase() === target.toLowerCase()
    ) {
      return existing.id;
    }
    if (existing.type && existing.type !== 'CNAME') {
      throw new HttpError(
        409,
        `A ${existing.type} record already exists for ${hostname}. Remove it in Cloudflare before connecting this domain.`,
      );
    }
    await cfJson(
      `/zones/${zone}/dns_records/${encodeURIComponent(existing.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          type: 'CNAME',
          name: hostname,
          content: target,
          proxied: true,
          ttl: 1,
          comment: 'Nyxen commission tunnel',
        }),
      },
    );
    return existing.id;
  }
  const { result: created } = await cfJson<DnsRecordPayload>(
    `/zones/${zone}/dns_records`,
    {
      method: 'POST',
      body: JSON.stringify({
        type: 'CNAME',
        name: hostname,
        content: target,
        proxied: true,
        ttl: 1,
        comment: 'Nyxen commission tunnel',
      }),
    },
  );
  if (!created?.id) {
    throw new HttpError(502, 'Cloudflare did not return the DNS record');
  }
  return created.id;
}

export async function deleteDnsRecord(
  zoneId: string,
  recordId: string,
): Promise<void> {
  const zone = encodeURIComponent(zoneId);
  try {
    await cfFetch(
      `/zones/${zone}/dns_records/${encodeURIComponent(recordId)}`,
      { method: 'DELETE' },
    );
  } catch (error) {
    // A record the owner already removed is still gone as far as we care.
    if (
      error instanceof HttpError &&
      /not found|could not find/i.test(error.message)
    ) {
      return;
    }
    throw error;
  }
}

/** Tunnel connection status, used to show whether a host is connected. */
export async function tunnelConnections(
  tunnelId: string,
): Promise<Array<{ clientId: string; startedAt: string }>> {
  const account = encodeURIComponent(cloudflareAccountId());
  const { result } = await cfJson<
    Array<{ client_id?: string; connected_at?: string; started_at?: string }>
  >(
    `/accounts/${account}/cfd_tunnel/${encodeURIComponent(tunnelId)}/connections`,
  );
  return (result ?? []).map((entry) => ({
    clientId: entry.client_id ?? '',
    startedAt: entry.connected_at ?? entry.started_at ?? '',
  }));
}

export function mcpHostOf(config: Config): string {
  return config.mcpOrigin
    ? new URL(config.mcpOrigin).hostname.toLowerCase()
    : '';
}
