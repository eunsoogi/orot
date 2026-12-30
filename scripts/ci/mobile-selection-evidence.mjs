import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  createGithubFetcher,
  gitIsAncestor,
  listMainRuns,
  MAX_RUNS_READ,
} from './main-run-history.mjs';

import { createPrMissEvidenceReader } from './mobile-pr-miss-evidence.mjs';

const execute = promisify(execFile);
const WORKFLOW = '.github/workflows/unit-test.yml';
const MAIN_EVENTS = Object.freeze({ [WORKFLOW]: ['push', 'schedule', 'workflow_dispatch'] });
/** Download one JSON file through the GitHub CLI that hosted runners provide. */
async function downloadJson(repository, token, runId, name, file) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-selection-'));
  try {
    const args = ['run', 'download', String(runId), '-R', repository, '-n', name, '-D', directory];
    const env = { ...process.env, ...(token && { GH_TOKEN: token }) };
    // Keep the existing request timeout while allowing the shared evidence reader to check
    // independent attempts concurrently instead of blocking the runner on each download.
    await execute('gh', args, { encoding: 'utf8', env, timeout: 60000 });
    return JSON.parse(readFileSync(join(directory, file), 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Read validation evidence only from runs whose origin the Actions API confirms. */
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

  const mainRuns = async () =>
    (await listMainRuns(WORKFLOW, MAIN_EVENTS, repository, readJson)).runs;

  return {
    artifact,
    mainRuns,
    isAncestor,
    readPrMisses: createPrMissEvidenceReader({ repository, readJson, download, now: () => now }),
    async jobs(run) {
      const list = await readJson(`${api}/runs/${run.id}/jobs?per_page=100&filter=latest`);
      if (list.jobs.length !== list.total_count) throw new Error('job list is incomplete');
      return list.jobs;
    },

    /** Find the newest map that main built before `revision`. */
    async mainMap(revision, { strict = false } = {}) {
      const finished = (await mainRuns()).filter(({ status }) => status === 'completed');
      for (const run of finished.slice(0, MAX_RUNS_READ)) {
        if (run.event !== 'push' || (strict && run.head_sha === revision)) continue;
        if (!isAncestor(run.head_sha, revision)) continue;
        const name = `ci-mobile-test-map-${run.id}-${run.run_attempt}`;
        const map = await artifact(run, name, 'map.json');
        if (map?.commitSha === run.head_sha && map.branch === 'main') return map;
      }
      return null;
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
