import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createGithubFetcher,
  gitIsAncestor,
  isTrustedMainHostRun,
} from './swift-host-recovery.mjs';

const WORKFLOW = '.github/workflows/unit-test.yml';
const MAIN_EVENTS = Object.freeze({ [WORKFLOW]: ['push', 'schedule', 'workflow_dispatch'] });
const MAX_PASS_AGE_MS = 24 * 3600 * 1000;
export const PASS_SCHEMA_VERSION = 1;

/** Accept only a finished, fully successful run of this workflow for this pull request's branch. */
export function isTrustedPullRequestRun(run, { repository, prNumber, branch, runId, now }) {
  const age = now - Date.parse(run?.created_at ?? '');
  return (
    run?.path === WORKFLOW &&
    run.event === 'pull_request' &&
    run.status === 'completed' &&
    run.conclusion === 'success' &&
    run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository &&
    run.head_repository.fork === false &&
    run.head_branch === branch &&
    (run.pull_requests ?? []).some((pull) => pull.number === prNumber) &&
    Number.isSafeInteger(run.id) &&
    run.id !== Number(runId) &&
    age >= 0 &&
    age < MAX_PASS_AGE_MS
  );
}

/** Bind a downloaded pass record to the run that GitHub says produced it. */
export function isPassRecord(record, run, prNumber) {
  return (
    record?.schemaVersion === PASS_SCHEMA_VERSION &&
    record.runId === run.id &&
    record.headSha === run.head_sha &&
    record.prNumber === prNumber &&
    Boolean(record.passed) &&
    typeof record.passed === 'object' &&
    Object.values(record.passed).every((digest) => /^[a-f0-9]{64}$/.test(digest))
  );
}

/** Download one JSON file through the GitHub CLI that hosted runners provide. */
function downloadJson(repository, token, runId, name, file) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-selection-'));
  try {
    const args = ['run', 'download', String(runId), '-R', repository, '-n', name, '-D', directory];
    const env = { ...process.env, GH_TOKEN: token };
    const result = spawnSync('gh', args, { encoding: 'utf8', env, timeout: 60000 });
    if (result.error || result.status !== 0) throw new Error(`artifact ${name} is unavailable`);
    return JSON.parse(readFileSync(join(directory, file), 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Read earlier results only from runs whose origin the Actions API confirms. */
export function createEvidenceReader({
  repository,
  token,
  readJson = createGithubFetcher(token),
  download = (...args) => downloadJson(repository, token, ...args),
  isAncestor = gitIsAncestor,
  now = Date.now(),
}) {
  const api = `repos/${repository}/actions`;
  const listRuns = async (query) =>
    (await readJson(`${api}/workflows/unit-test.yml/runs?${query}`)).workflow_runs;

  /** Return null when the run never published the artifact; a failed download throws. */
  const artifact = async (run, name, file) => {
    const list = await readJson(`${api}/runs/${run.id}/artifacts?per_page=100&name=${name}`);
    const found = list.artifacts.some((entry) => entry.name === name && !entry.expired);
    return found ? download(run.id, name, file) : null;
  };

  const mainRuns = async (limit, { excludedRunId, unfinished = false } = {}) => {
    const status = unfinished ? '' : '&status=completed';
    const runs = await listRuns(`branch=main${status}&per_page=${limit}`);
    // A fork can name its branch main, but its pull request events are not main's results.
    return runs.filter(
      (run) =>
        run.id !== Number(excludedRunId) &&
        isTrustedMainHostRun({ ...run, status: 'completed' }, repository, MAIN_EVENTS),
    );
  };

  return {
    artifact,
    mainRuns,
    isAncestor,
    jobs: async (run) =>
      (await readJson(`${api}/runs/${run.id}/jobs?per_page=100&filter=latest`)).jobs,

    /** Find the newest map that main built before `revision`. */
    async mainMap(revision, { strict = false } = {}) {
      for (const run of await mainRuns(30)) {
        if (run.event !== 'push' || (strict && run.head_sha === revision)) continue;
        if (!isAncestor(run.head_sha, revision)) continue;
        const name = `ci-mobile-test-map-${run.id}-${run.run_attempt}`;
        const map = await artifact(run, name, 'map.json');
        if (map?.commitSha === run.head_sha && map.branch === 'main') return map;
      }
      return null;
    },

    async priorPasses({ prNumber, branch, runId }) {
      const query = `event=pull_request&status=success&per_page=10&branch=${encodeURIComponent(branch)}`;
      const trusted = (await listRuns(query)).filter((run) =>
        isTrustedPullRequestRun(run, { repository, prNumber, branch, runId, now }),
      );
      const records = [];
      for (const run of trusted.slice(0, 5)) {
        const name = `ci-mobile-pass-evidence-${run.id}-${run.run_attempt}`;
        const record = await artifact(run, name, 'evidence.json');
        if (isPassRecord(record, run, prNumber)) records.push(record);
      }
      return records;
    },

    /** Find what the merged pull request actually ran, so an omission there is never forgotten. */
    async mergedPlan(revision) {
      const pulls = await readJson(`repos/${repository}/commits/${revision}/pulls`);
      const pull = pulls.find((entry) => entry.merge_commit_sha === revision);
      if (!pull) return null;
      const runs = await listRuns(`event=pull_request&head_sha=${pull.head.sha}&per_page=10`);
      for (const run of runs.filter((entry) => entry.conclusion === 'success')) {
        for (let attempt = run.run_attempt; attempt > 0; attempt -= 1) {
          const plan = await artifact(run, `ci-mobile-plan-${run.id}-${attempt}`, 'plan.json');
          if (plan) return plan;
        }
      }
      throw new Error(`the plan of pull request ${pull.number} is unavailable`);
    },
  };
}
