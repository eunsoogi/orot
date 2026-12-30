/**
 * Collect real hosted comparisons for a qualification record. It only reads GitHub and prints what
 * it found; a person reviews the result, links the report and commits the record.
 *
 * Usage: node scripts/ci/collect-mobile-qualification.mjs --since <ISO time> [--output <file>]
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createEvidenceReader } from './mobile-selection-evidence.mjs';
import { MOBILE_SHARD_COUNT } from './mobile-selection-plan.mjs';
import { currentVersions, evaluateQualification } from './mobile-selection-qualification.mjs';

const REPOSITORY = 'eunsoogi/orot';
const API = `repos/${REPOSITORY}/actions`;
const PARALLEL_READS = 8;
const execute = promisify(execFile);

async function api(path, filter) {
  const args = ['api', '--paginate', path, '--jq', `${filter} | tojson`];
  const { stdout } = await execute('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout.split('\n').filter(Boolean).map(JSON.parse);
}

/**
 * Sum the job time of one complete run. Runs with another number of shards also spend another amount
 * of setup time, so mixing them would distort the cost comparison between main and pull requests.
 */
export function completeRunSeconds(jobs) {
  const shards = new Set(jobs.map(([name]) => /^mobile_shard_([1-5]) \//.exec(name)?.[1]));
  if (jobs.length !== MOBILE_SHARD_COUNT || shards.size !== jobs.length || shards.has(undefined))
    return null;
  if (jobs.some(([, conclusion]) => conclusion !== 'success')) return null;
  return jobs.reduce((sum, [, , from, to]) => sum + (Date.parse(to) - Date.parse(from)) / 1000, 0);
}

async function mobileSeconds(runId) {
  const filter = '.jobs[] | select(.name | startswith("mobile_shard_"))';
  const fields = '[.name, .conclusion, .started_at, .completed_at]';
  return completeRunSeconds(
    await api(`${API}/runs/${runId}/jobs?per_page=100`, `${filter} | ${fields}`),
  );
}

async function readRuns(runs) {
  const results = [];
  const pending = [...runs];
  const read = async () => {
    for (let next = pending.shift(); next; next = pending.shift()) {
      const main = next.event === 'push' && next.branch === 'main';
      if (!main && (next.event !== 'pull_request' || next.fork !== false)) continue;
      results.push({ ...next, main, seconds: await mobileSeconds(next.id) });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_READS }, read));
  return results.sort((a, b) => a.id - b.id);
}

/** Keep measured full-run cost separate from the authoritative paired comparison evidence. */
export function countCollectionSeconds(runs) {
  const collectionSeconds = { main: [], pullRequest: [] };
  for (const { main, seconds } of runs) {
    if (seconds) collectionSeconds[main ? 'main' : 'pullRequest'].push(seconds);
  }
  return collectionSeconds;
}

/** Only exhausted, provenance-checked full comparisons can establish a new reviewed frontier. */
export async function collectReviewedSelection(evidence, anchor) {
  const collected = await evidence.readPrMisses({ anchor, includeReviewed: true });
  return {
    complete: collected.complete,
    selection: {
      source: anchor.selectorVersion,
      comparisons: collected.comparisons
        .filter(({ selectorVersion }) => selectorVersion === anchor.selectorVersion)
        .map(({ runId, headSha, missedTests }) => [runId, headSha, missedTests.length]),
    },
  };
}

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const since = option('--since');
  if (!since) throw new Error('Usage: --since <ISO time> [--output <file>]');
  const versions = currentVersions();
  // Capture the observation frontier before enumeration. Attempts completing later must still be
  // checked by the live evidence reader, even if their original run is inside this window.
  const startedAt = new Date(since).toISOString();
  const reviewedThrough = new Date().toISOString();
  const listed = await api(
    `${API}/workflows/unit-test.yml/runs?per_page=100&status=completed&created=>=${since}`,
    '.workflow_runs[] | {id, event, branch: .head_branch, head: .head_sha, fork: .head_repository.fork}',
  );
  const runs = await readRuns(listed);
  // Cost measurements and the complete PR comparison frontier have separate evidence owners.
  const report = `https://github.com/${REPOSITORY}/issues/1#issuecomment-1`;
  const anchor = { selectorVersion: versions.selection, report, startedAt, reviewedThrough };
  const evidence = createEvidenceReader({
    repository: REPOSITORY,
    token: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
    now: Date.parse(reviewedThrough),
    readJson: async (path) => {
      const { stdout } = await execute('gh', ['api', path], { maxBuffer: 64 * 1024 * 1024 });
      return JSON.parse(stdout);
    },
  });
  const reviewed = await collectReviewedSelection(evidence, anchor);
  const placeholder = 'replace with the link to the reviewed report comment';
  const record = {
    schemaVersion: 1,
    report: placeholder,
    // Missing proof may be inspected, but cannot be made a qualification merely by linking a
    // report. A later exhaustive collection must establish its own real reviewed frontier.
    prEvidenceAnchor: reviewed.complete ? { ...anchor, report: placeholder } : null,
    collectionSeconds: countCollectionSeconds(runs),
    selection: reviewed.selection,
    corrections: [],
  };
  // Judge the measurements alone; the placeholder link still keeps the written record inactive.
  const linked = {
    ...record,
    report,
    prEvidenceAnchor: record.prEvidenceAnchor && { ...record.prEvidenceAnchor, report },
  };
  const { reason } = evaluateQualification(JSON.stringify(linked), versions);
  const { comparisons: selection } = record.selection;
  const misses = selection.filter(([, , missed]) => missed);
  console.log(
    JSON.stringify(
      {
        comparisons: selection.length,
        misses,
        completePrEvidence: reviewed.complete,
        reason,
      },
      null,
      2,
    ),
  );
  if (option('--output')) writeFileSync(option('--output'), `${JSON.stringify(record)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
