import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { PRODUCTION_CACHE_REF } from '../../ios-production-retention.mjs';

export const REPO = 'eunsoogi/orot';
export const FAKE_TOKEN = 'ghu_syntheticRetentionToken987654';
export const CLI_PATH = resolve('scripts/ci/ios-production-retention-cli.mjs');

export const makeProductionKey = (digit, macos = '27.0.1') =>
  `orot-ios-production-v1-macOS-ARM64-macos-${macos}-xcode-${'a'.repeat(64)}-platform-${'b'.repeat(64)}-source-${digit.repeat(64)}`;

export const makeCacheEntry = ({ digit = '1', ...rest } = {}) => ({
  id: 100,
  key: makeProductionKey(digit),
  ref: PRODUCTION_CACHE_REF,
  createdAt: '2026-12-19T21:54:32.154694Z',
  sizeInBytes: 1_149_000_000,
  repository: REPO,
  owned: true,
  active: false,
  usable: true,
  upload: 'success',
  ...rest,
});

export const makeSnapshot = (entries, runs = [], inv = {}, ar = {}) => ({
  inventory: { complete: true, repository: REPO, entries, incompleteReason: null, ...inv },
  activeRuns: { complete: true, runs, incompleteReason: null, ...ar },
});

export const toApiCacheRow = ({
  id,
  key,
  ref,
  createdAt: created_at,
  sizeInBytes: size_in_bytes,
}) => ({
  id,
  key,
  ref,
  created_at,
  size_in_bytes,
});

export function makeJsonResponse(body, { status = 200, link = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'link' ? link : null) },
    json: async () => body,
  };
}

export const noActiveRunsRecheck = async () => ({
  complete: true,
  runs: [],
  incompleteReason: null,
});

export async function withMockRetentionServer(
  {
    cacheRows,
    totalCount,
    totalBytes,
    deleteStatus = 204,
    activeRuns = () => [],
    onRequest = null,
  },
  fn,
) {
  const deleted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (onRequest) onRequest(req, url);
    if (req.method === 'DELETE' && url.pathname.startsWith(`/repos/${REPO}/actions/caches/`)) {
      const id = Number(url.pathname.split('/').pop());
      deleted.push(id);
      res.writeHead(typeof deleteStatus === 'function' ? deleteStatus(id) : deleteStatus);
      return res.end();
    }
    res.setHeader('content-type', 'application/json');
    if (url.pathname.endsWith('/actions/cache/usage')) {
      const rows = typeof cacheRows === 'function' ? cacheRows('usage') : cacheRows;
      const computedBytes = rows.reduce((sum, row) => sum + (row.size_in_bytes ?? 0), 0);
      return res.end(
        JSON.stringify({
          full_name: REPO,
          active_caches_size_in_bytes: totalBytes ?? computedBytes,
          active_caches_count: totalCount ?? rows.length,
        }),
      );
    }
    if (url.pathname.endsWith('/actions/caches')) {
      const rows = typeof cacheRows === 'function' ? cacheRows('caches', url) : cacheRows;
      return res.end(JSON.stringify({ total_count: rows.length, actions_caches: rows }));
    }
    const status = url.searchParams.get('status');
    const runs = typeof activeRuns === 'function' ? activeRuns(status) : activeRuns;
    return res.end(JSON.stringify({ total_count: runs.length, workflow_runs: runs }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await fn(`http://127.0.0.1:${server.address().port}`, deleted);
  } finally {
    server.close();
  }
}

export function runRetentionCli(args, env) {
  return new Promise((resolveRun, reject) => {
    const defaults = {
      GITHUB_ACTIONS: 'false',
      GITHUB_EVENT_NAME: '',
      GITHUB_REF: '',
      OROT_PRODUCTION_REPOSITORY_FORK: '',
      OROT_PRODUCTION_RETENTION_CONSISTENCY_DELAY_MS: '10',
    };
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      env: { ...process.env, ...defaults, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (status) => resolveRun({ status, stdout, stderr }));
  });
}
