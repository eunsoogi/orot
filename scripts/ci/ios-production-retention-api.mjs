import {
  ACTIVE_RUN_STATUSES,
  PRODUCTION_CACHE_PREFIX,
  PRODUCTION_CACHE_REF,
  isManagedProductionCacheKey,
} from './ios-production-retention.mjs';

const DEFAULT_API_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 15_000;
const KNOWN_PREFIXES = [
  PRODUCTION_CACHE_PREFIX,
  ...'orot-quality-tools- orot-onnx-swiftpm-archives-v1- node-cache-macOS- node-cache-Linux- tsbuildinfo- orot-pnpm-cache-'.split(
    ' ',
  ),
];
const safeInt = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

/** Remove explicit secrets and standard GitHub credential formats before logging or saving evidence. */
export function redactSecrets(text, secretValues = []) {
  let sanitized = String(text ?? '');
  for (const secret of secretValues) {
    if (typeof secret === 'string' && secret.length >= 6) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }
  return sanitized
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]+\b/g, '[REDACTED]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]+\b/g, '[REDACTED]');
}

/** Validate token, repository identity, and base URL shared by read and apply API modules. */
export function resolveRepositoryApiContext(repository, token, apiUrl = DEFAULT_API_URL) {
  if (typeof token !== 'string' || !token) throw new Error('GitHub API token is unavailable.');
  const parts = typeof repository === 'string' ? repository.split('/') : [];
  if (parts.length !== 2 || parts.some((part) => !/^[A-Za-z0-9_.-]+$/.test(part)))
    throw new Error('Repository identity must match owner/repo.');
  const baseUrl = new URL(apiUrl);
  const repoPath = `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
  return { apiBase: baseUrl.href.replace(/\/+$/, ''), expectedOrigin: baseUrl.origin, repoPath };
}

function summarizePrefixes(rows) {
  const buckets = new Map();
  for (const row of rows) {
    const key = typeof row.key === 'string' ? row.key : '';
    const known = KNOWN_PREFIXES.find((p) => key.startsWith(p));
    const parts = key.split('-');
    const prefix =
      known ?? (key ? (parts.length > 1 ? `${parts[0]}-${parts[1]}-` : parts[0]) : 'unknown');
    const cur = buckets.get(prefix) ?? { count: 0, bytes: 0 };
    buckets.set(prefix, { count: cur.count + 1, bytes: cur.bytes + safeInt(row.size_in_bytes) });
  }
  return Object.fromEntries([...buckets.entries()].sort((a, b) => b[1].bytes - a[1].bytes));
}

// This adapter issues strictly read-only GET requests; mutations live in ios-production-retention-apply.mjs.
async function getJson(urlString, token, fetchImpl, expectedOrigin) {
  const parsed = new URL(urlString);
  if (parsed.origin !== expectedOrigin)
    throw new Error('GitHub API request left its configured origin.');
  const response = await fetchImpl(urlString, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      redactSecrets(`GitHub API GET ${parsed.pathname} returned HTTP ${response.status}`, [token]),
    );
  }
  const link = response.headers?.get?.('link');
  const nextMatch = typeof link === 'string' ? link.match(/<([^>]+)>;\s*rel="next"/) : null;
  return { data: await response.json(), nextLink: nextMatch?.[1] ?? null };
}

async function fetchPaginated(firstUrl, arrayKey, { token, fetchImpl, expectedOrigin, maxPages }) {
  const items = [];
  let nextUrl = firstUrl;
  let expectedTotal = null;
  for (let page = 1; nextUrl && page <= maxPages; page += 1) {
    const { data, nextLink } = await getJson(nextUrl, token, fetchImpl, expectedOrigin);
    if (!Array.isArray(data?.[arrayKey]))
      return { complete: false, items, reason: `missing_array_${arrayKey}` };
    if (expectedTotal === null && Number.isSafeInteger(data.total_count) && data.total_count >= 0) {
      expectedTotal = data.total_count;
    }
    items.push(...data[arrayKey]);
    if (nextLink && new URL(nextLink).origin !== expectedOrigin) {
      throw new Error('GitHub API pagination link left its configured origin.');
    }
    nextUrl = nextLink;
  }
  if (nextUrl) return { complete: false, items, reason: 'pagination_limit_exceeded' };
  if (expectedTotal !== null && items.length !== expectedTotal) {
    return { complete: false, items, reason: 'total_count_mismatch' };
  }
  return { complete: true, items, reason: null };
}

function normalizeCacheRow(row, repository, usageFullName) {
  return {
    id: row?.id,
    key: row?.key,
    ref: row?.ref,
    version: row?.version,
    createdAt: row?.created_at,
    lastAccessedAt: row?.last_accessed_at,
    sizeInBytes: row?.size_in_bytes,
    repository,
    owned: usageFullName === repository && row?.ref === PRODUCTION_CACHE_REF,
    active: false,
    upload: 'success',
    usable:
      isManagedProductionCacheKey(row?.key) &&
      Number.isSafeInteger(row?.size_in_bytes) &&
      row.size_in_bytes > 0,
  };
}

/** Collect a read-only GitHub Actions cache and active-run snapshot for retention planning. */
export async function inspectLiveProductionCaches({
  repository,
  token,
  apiUrl = DEFAULT_API_URL,
  fetchImpl = fetch,
  fullInventory = false,
}) {
  const { apiBase, expectedOrigin, repoPath } = resolveRepositoryApiContext(
    repository,
    token,
    apiUrl,
  );
  const reqOpts = { token, fetchImpl, expectedOrigin };
  const { data: usage } = await getJson(
    `${apiBase}${repoPath}/actions/cache/usage`,
    token,
    fetchImpl,
    expectedOrigin,
  );
  const query = fullInventory ? '' : `key=${encodeURIComponent(PRODUCTION_CACHE_PREFIX)}&`;
  const cachePage = await fetchPaginated(
    `${apiBase}${repoPath}/actions/caches?${query}per_page=100`,
    'actions_caches',
    {
      ...reqOpts,
      maxPages: fullInventory ? 50 : 10,
    },
  );
  const totalBytes = Number.isSafeInteger(usage?.active_caches_size_in_bytes)
    ? usage.active_caches_size_in_bytes
    : null;
  const totalCount = Number.isSafeInteger(usage?.active_caches_count)
    ? usage.active_caches_count
    : null;
  const managedRows = cachePage.items.filter(
    (r) => typeof r?.key === 'string' && r.key.startsWith(PRODUCTION_CACHE_PREFIX),
  );
  const managedBytes = managedRows.reduce((sum, r) => sum + safeInt(r.size_in_bytes), 0);
  const extraUnrelated =
    fullInventory || totalCount === null || totalBytes === null
      ? {}
      : {
          preservedUnrelatedCount: Math.max(0, totalCount - managedRows.length),
          preservedUnrelatedBytes: Math.max(0, totalBytes - managedBytes),
        };
  const inventory = {
    complete: cachePage.complete && usage?.full_name === repository,
    repository: usage?.full_name ?? null,
    entries: cachePage.items.map((row) => normalizeCacheRow(row, repository, usage?.full_name)),
    observedTotalBytes: totalBytes,
    observedTotalCount: totalCount,
    ...extraUnrelated,
    incompleteReason:
      usage?.full_name !== repository ? 'usage_repository_mismatch' : cachePage.reason,
  };
  const runsById = new Map();
  let runsComplete = true;
  let runsIncompleteReason = null;
  for (const status of ACTIVE_RUN_STATUSES) {
    const runPage = await fetchPaginated(
      `${apiBase}${repoPath}/actions/runs?status=${encodeURIComponent(status)}&per_page=100`,
      'workflow_runs',
      { ...reqOpts, maxPages: 5 },
    );
    if (!runPage.complete) {
      runsComplete = false;
      runsIncompleteReason = `${status}:${runPage.reason}`;
    }
    for (const r of runPage.items) {
      if (r?.id == null) continue;
      runsById.set(String(r.id), {
        id: r.id,
        path: r.path,
        name: r.name,
        status: r.status,
        event: r.event,
        headBranch: r.head_branch,
        createdAt: r.created_at,
        repository: r.repository?.full_name,
      });
    }
  }
  return {
    inventory,
    activeRuns: {
      complete: runsComplete,
      runs: [...runsById.values()],
      incompleteReason: runsIncompleteReason,
    },
    usage: {
      fullName: usage?.full_name ?? null,
      activeCachesSizeInBytes: totalBytes,
      activeCachesCount: totalCount,
    },
    prefixBreakdown: fullInventory ? summarizePrefixes(cachePage.items) : null,
  };
}

export function formatRetentionLogLine(plan, applyResult = null) {
  const s = plan?.storage ?? {};
  const parts = [
    'IOS_PRODUCTION_CACHE_RETENTION',
    `mode=${applyResult ? 'apply' : (plan?.mode ?? 'dry-run')}`,
    `deletion_authorized=${Boolean(applyResult ? applyResult.deletionAuthorized : plan?.deletionAuthorized)}`,
    `blocked=${Boolean(plan?.blocked)}`,
    `reason=${plan?.reason ?? 'unknown'}`,
    `managed_count=${s.managedCount ?? 0}`,
    `evict_count=${plan?.evictIds?.length ?? 0}`,
    `retained_id=${plan?.retained?.id ?? 'none'}`,
    `retained_key=${plan?.retained?.key ?? 'none'}`,
    `observed_total_bytes=${s.observedTotalBytes ?? 'unknown'}`,
    `managed_bytes_before=${s.managedBytesBefore ?? 0}`,
    `reclaimable_bytes=${s.reclaimableBytes ?? 0}`,
    `projected_total_bytes_after=${s.projectedTotalBytesAfter ?? 'unknown'}`,
    `blocking_runs=${plan?.blockingRuns?.length ?? 0}`,
  ];
  if (applyResult) {
    parts.push(
      `deleted_count=${applyResult.deletedIds.length} already_evicted_count=${applyResult.alreadyEvictedIds.length} failed_count=${applyResult.failedIds.length} reclaimed_bytes=${applyResult.reclaimedBytes} apply_reason=${applyResult.reason}`,
    );
  }
  return parts.join(' ');
}
