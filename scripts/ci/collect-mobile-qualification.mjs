/**
 * Collect real hosted comparisons for a qualification record. It only reads GitHub and prints what
 * it found; a person reviews the result, links the report and commits the record.
 *
 * Usage: node scripts/ci/collect-mobile-qualification.mjs --since <ISO time> [--output <file>]
 */
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  evaluateQualification,
  REUSE_SOURCES,
  SELECTION_SOURCES,
  sourceDigest,
} from './mobile-selection-qualification.mjs';

const REPOSITORY = 'eunsoogi/orot';
const API = `repos/${REPOSITORY}/actions`;
const PARALLEL_READS = 8;
const execute = promisify(execFile);
const run = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: 'pipe' });

async function api(path, filter) {
  const args = ['api', '--paginate', path, '--jq', `${filter} | tojson`];
  const { stdout } = await execute('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout.split('\n').filter(Boolean).map(JSON.parse);
}

/** Tell whether a pull request run used these exact sources: its base has them, its change does not. */
function usedSources(base, head, sources, digest) {
  try {
    if (run('git', ['diff', '--name-only', `${base}...${head}`, '--', ...sources])) return false;
    return sourceDigest(sources, (path) => run('git', ['show', `${base}:${path}`])) === digest;
  } catch {
    return false;
  }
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

async function mobileSeconds(runId) {
  const filter = '.jobs[] | select(.name | startswith("mobile_shard_"))';
  const fields = '[.conclusion, .started_at, .completed_at]';
  const jobs = await api(`${API}/runs/${runId}/jobs?per_page=100`, `${filter} | ${fields}`);
  if (jobs.length !== 3 || jobs.some(([conclusion]) => conclusion !== 'success')) return null;
  return jobs.reduce((sum, [, from, to]) => sum + (Date.parse(to) - Date.parse(from)) / 1000, 0);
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

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const since = option('--since');
  if (!since) throw new Error('Usage: --since <ISO time> [--output <file>]');
  const current = {
    selection: sourceDigest(SELECTION_SOURCES),
    reuse: sourceDigest(REUSE_SOURCES),
  };
  const listed = await api(
    `${API}/workflows/unit-test.yml/runs?per_page=100&status=completed&created=>=${since}`,
    '.workflow_runs[] | {id, event, branch: .head_branch, head: .head_sha, fork: .head_repository.fork}',
  );
  const runs = await readRuns(listed);
  const commits = [
    ...new Set(
      runs.flatMap(({ head, selection }) =>
        selection?.length ? [head, selection[0].baseSha] : [],
      ),
    ),
  ];
  if (commits.length) run('git', ['fetch', '--quiet', '--no-tags', 'origin', ...commits]);
  const selection = [];
  const reuse = [];
  const excluded = {};
  const seconds = { main: [], pullRequest: [] };
  const skip = (reason) => (excluded[reason] = (excluded[reason] ?? 0) + 1);
  // Attempts of one run count once, and a miss in any attempt counts against that run.
  const missed = (attempts, field) => new Set(attempts.flatMap((attempt) => attempt[field])).size;
  for (const found of runs) {
    if (found.seconds) seconds[found.main ? 'main' : 'pullRequest'].push(found.seconds);
    if (found.main) continue;
    if (!found.selection.length) {
      skip('incomplete');
      continue;
    }
    const { id, head } = found;
    const made = (sources, digest) =>
      usedSources(found.selection[0].baseSha, head, sources, digest);
    if (made(SELECTION_SOURCES, current.selection))
      selection.push([id, head, missed(found.selection, 'falseNegatives')]);
    else skip('another-selector');
    const proposed = Math.max(0, ...found.reuse.map((attempt) => attempt.proposedCount));
    if (proposed > 0 && made(REUSE_SOURCES, current.reuse))
      reuse.push([id, head, missed(found.reuse, 'missed'), proposed]);
  }
  const record = {
    schemaVersion: 1,
    report: 'replace with the link to the reviewed report comment',
    collectionSeconds: seconds,
    selection: { source: current.selection, comparisons: selection },
    reuse: { source: current.reuse, comparisons: reuse },
    corrections: [],
  };
  // Judge the measurements alone; the placeholder link still keeps the written record inactive.
  const linked = { ...record, report: `https://github.com/${REPOSITORY}/issues/1#issuecomment-1` };
  const { reason, reuseReason } = evaluateQualification(JSON.stringify(linked), current);
  const misses = selection.filter(([, , missed]) => missed);
  console.log(
    JSON.stringify(
      { comparisons: selection.length, misses, excluded, reason, reuse: reuse.length, reuseReason },
      null,
      2,
    ),
  );
  if (option('--output')) writeFileSync(option('--output'), `${JSON.stringify(record)}\n`);
}

await main(process.argv.slice(2));
