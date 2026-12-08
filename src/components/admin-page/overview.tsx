import { useCallback, useEffect, useState } from 'react';
import {
  FaChartLine,
  FaClock,
  FaDatabase,
  FaExclamationTriangle,
  FaGithub,
  FaMusic,
  FaSyncAlt,
  FaUsers,
} from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { Banner, Section, StatTile, api, message } from './ui';

interface Health {
  ok: boolean;
  uptimeSeconds: number;
  cache: {
    cacheHits: number;
    cacheStale: number;
    cacheMisses: number;
    apiErrors: number;
    staticFiles: number;
  };
  static: string;
}

/** Server uptime reads better in days and hours than in six digits. */
const uptime = (seconds: number): { value: string; unit: string } => {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0)
    return { value: `${days}d ${hours}h`, unit: 'since last restart' };
  if (hours > 0)
    return { value: `${hours}h ${minutes}m`, unit: 'since last restart' };
  return { value: `${minutes}m`, unit: 'since last restart' };
};

const percent = (part: number, total: number): string =>
  total > 0 ? `${Math.round((part / total) * 100)}%` : '—';

const OverviewPage = ({ form, settings }: AdminPageProps) => {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    setChecking(true);
    try {
      const data = await api<Health>('/health');
      setHealth(data);
      setHealthError(null);
    } catch (err) {
      setHealth(null);
      setHealthError(message(err));
    } finally {
      setChecking(false);
      setCheckedAt(new Date().toLocaleTimeString());
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const cache = health?.cache;
  const requests =
    (cache?.cacheHits ?? 0) +
    (cache?.cacheStale ?? 0) +
    (cache?.cacheMisses ?? 0);
  const socialsFilled = Object.values(form.social).filter((value) =>
    value.trim(),
  ).length;
  const statsfmUser = (
    CONFIG as { listening?: { statsfm?: { username?: string } } }
  ).listening?.statsfm?.username;

  return (
    <div className="space-y-6">
      {healthError && <Banner tone="error">{healthError}</Banner>}

      <Section
        icon={<FaChartLine className="w-4 h-4" />}
        title="Traffic and cache"
        description="Counters since the server started. The response cache is what keeps upstream calls down; a stale hit is served immediately and refreshed behind it."
      >
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-3">
          <StatTile
            label="Uptime"
            value={health ? uptime(health.uptimeSeconds).value : '—'}
            unit={health ? uptime(health.uptimeSeconds).unit : 'loading'}
          />
          <StatTile
            label="API requests"
            value={requests.toLocaleString()}
            unit={`${cache?.cacheHits ?? 0} from cache`}
          />
          <StatTile
            label="Cache hit rate"
            value={percent(cache?.cacheHits ?? 0, requests)}
            unit="served without upstream"
          />
          <StatTile
            label="Stale served"
            value={(cache?.cacheStale ?? 0).toLocaleString()}
            unit="answered, then refreshed"
          />
          <StatTile
            label="Cache misses"
            value={(cache?.cacheMisses ?? 0).toLocaleString()}
            unit="upstream fetched"
          />
          <StatTile
            label="API errors"
            value={(cache?.apiErrors ?? 0).toLocaleString()}
            unit="failed upstream calls"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 mt-4 text-xs text-base-content/40">
          <button
            type="button"
            onClick={() => void load()}
            disabled={checking}
            className="btn btn-xs btn-ghost gap-2 rounded-full"
          >
            <FaSyncAlt
              className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`}
            />
            Refresh
          </button>
          {checkedAt && <span>Checked at {checkedAt}</span>}
          {health && (
            <>
              <span className="flex items-center gap-1.5">
                <FaDatabase className="w-3 h-3" />
                {health.cache.staticFiles.toLocaleString()} static files
              </span>
              <span className="flex items-center gap-1.5">
                <FaClock className="w-3 h-3" />
                cache TTL built in
              </span>
            </>
          )}
        </div>
      </Section>

      <Section
        icon={<FaUsers className="w-4 h-4" />}
        title="Site at a glance"
        description="What the pages and cards read right now. Edit these on the SEO, Socials and Site pages."
      >
        <dl className="grid gap-4 sm:grid-cols-2">
          <div className="glass-surface rounded-xl px-4 py-3">
            <dt className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
              GitHub profile
            </dt>
            <dd className="text-sm text-base-content flex items-center gap-2">
              <FaGithub className="w-3.5 h-3.5 text-base-content/50" />
              {form.username || CONFIG.github.username}
            </dd>
          </div>
          <div className="glass-surface rounded-xl px-4 py-3">
            <dt className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
              Socials shown
            </dt>
            <dd className="text-sm text-base-content">
              {socialsFilled} of {Object.keys(form.social).length} set
            </dd>
          </div>
          <div className="glass-surface rounded-xl px-4 py-3">
            <dt className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
              Listening
            </dt>
            <dd className="text-sm text-base-content flex items-center gap-2">
              <FaMusic className="w-3.5 h-3.5 text-base-content/50" />
              {statsfmUser
                ? `stats.fm/${statsfmUser}`
                : 'stats.fm not configured'}
            </dd>
          </div>
          <div className="glass-surface rounded-xl px-4 py-3">
            <dt className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
              Admin pages
            </dt>
            <dd className="text-sm text-base-content">
              {settings.settings.updatedAt
                ? `Settings saved ${new Date(settings.settings.updatedAt).toLocaleDateString()}`
                : 'Using the repository config'}
            </dd>
          </div>
        </dl>

        {!health && !healthError && (
          <div className="animate-pulse rounded-xl bg-base-content/10 h-16 w-full mt-4" />
        )}
        {health && health.cache.apiErrors > 0 && (
          <p className="text-xs text-warning mt-4 flex items-start gap-2">
            <FaExclamationTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
            Some upstream calls failed. The server log has the status and
            reason; the site keeps serving the last good copy.
          </p>
        )}
      </Section>
    </div>
  );
};

export default OverviewPage;
