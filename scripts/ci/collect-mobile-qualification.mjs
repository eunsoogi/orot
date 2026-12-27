/**
 * Collect real hosted comparisons for a qualification record. It only reads GitHub and prints what
 * it found; a person reviews the result, links the report and commits the record.
 *
 * Usage: node scripts/ci/collect-mobile-qualification.mjs --since <ISO time> [--output <file>]
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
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

async function comparisons(runId) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-qualification-'));
  try {
    const pattern = ['-p', 'ci-mobile-shadow-pilot-*', '-D', directory];
    await execute('gh', ['run', 'download', `${runId}`, '-R', REPOSITORY, ...pattern]).catch(
      () => {},
    );
    const read = (file) =>
      readdirSync(directory).flatMap((name) => {
        try {
          return [JSON.parse(readFileSync(join(directory, name, file), 'utf8'))];
        } catch {
          return [];
        }
      });
    return {
      selection: read('comparison.json').filter((value) => value.comparisonStatus === 'completed'),
      reuse: read('reuse-comparison.json').filter((value) => value.complete === true),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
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
      const found = main ? null : await comparisons(next.id);
      results.push({ ...next, main, seconds: await mobileSeconds(next.id), ...found });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_READS }, read));
  return results.sort((a, b) => a.id - b.id);
}

/** Count each run once, using only attempts that recorded the current versions. */
export function countComparisons(runs, versions) {
  const selection = [];
  const reuse = [];
  const excluded = {};
  const collectionSeconds = { main: [], pullRequest: [] };
  const skip = (reason) => (excluded[reason] = (excluded[reason] ?? 0) + 1);
  // A miss in any attempt counts against the run.
  const missed = (attempts, field) => new Set(attempts.flatMap((attempt) => attempt[field])).size;
  for (const { id, head, main, seconds, ...found } of runs) {
    if (seconds) collectionSeconds[main ? 'main' : 'pullRequest'].push(seconds);
    if (main) continue;
    // Comparisons made before versions were recorded belong to an unknown selector.
    const current = found.selection.filter(
      ({ selectorVersion }) => selectorVersion === versions.selection,
    );
    if (current.length) selection.push([id, head, missed(current, 'falseNegatives')]);
    else skip(found.selection.length ? 'another-selector' : 'incomplete');
    const reused = found.reuse.filter(({ reuseVersion }) => reuseVersion === versions.reuse);
    const proposed = Math.max(0, ...reused.map((attempt) => attempt.proposedCount));
    if (proposed > 0) reuse.push([id, head, missed(reused, 'missed'), proposed]);
  }
  return {
    collectionSeconds,
    selection: { source: versions.selection, comparisons: selection },
    reuse: { source: versions.reuse, comparisons: reuse },
    excluded,
  };
}

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const since = option('--since');
  if (!since) throw new Error('Usage: --since <ISO time> [--output <file>]');
  const versions = currentVersions();
  const listed = await api(
    `${API}/workflows/unit-test.yml/runs?per_page=100&status=completed&created=>=${since}`,
    '.workflow_runs[] | {id, event, branch: .head_branch, head: .head_sha, fork: .head_repository.fork}',
  );
  const runs = await readRuns(listed);
  const { excluded, ...measured } = countComparisons(runs, versions);
  const record = {
    schemaVersion: 1,
    report: 'replace with the link to the reviewed report comment',
    ...measured,
    corrections: [],
  };
  // Judge the measurements alone; the placeholder link still keeps the written record inactive.
  const linked = { ...record, report: `https://github.com/${REPOSITORY}/issues/1#issuecomment-1` };
  const { reason, reuseReason } = evaluateQualification(JSON.stringify(linked), versions);
  const { comparisons: selection } = record.selection;
  const misses = selection.filter(([, , missed]) => missed);
  console.log(
    JSON.stringify(
      {
        comparisons: selection.length,
        misses,
        excluded,
        reason,
        reuse: record.reuse.comparisons.length,
        reuseReason,
      },
      null,
      2,
    ),
  );
  if (option('--output')) writeFileSync(option('--output'), `${JSON.stringify(record)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
