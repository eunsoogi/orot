import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRecord, parseChange } from './code-size-budgets.mjs';
import { createEvidenceReader } from './mobile-selection-evidence.mjs';
import { checkoutFiles, commitFiles, git } from './repository-files.mjs';

// What the feature list check knows about the commit that a pull request merges onto. A pull request
// fails only for a mismatch that it creates; one of a stage of #4907 also fails for those of main.

export const LOSSES = 'losses.json';
const MAX_RUNS = 10;

/** The issue of the stage that the pull request's own record names, or null. */
export function ownStage(root, base) {
  const [merged, files] = [commitFiles(root, base).paths, checkoutFiles(root)];
  const own = [...files.paths].filter((path) => isRecord(path) && !merged.has(path));
  return own.map((path) => parseChange(path, files.readFile(path)).stage).find(Boolean) ?? null;
}

/** Read the app source and the list of a commit from a temporary folder. */
export async function withCommit(root, commit, paths, read) {
  const directory = mkdtempSync(join(tmpdir(), 'user-features-'));
  try {
    const input = execFileSync('git', ['-C', root, 'archive', commit, ...paths], {
      maxBuffer: 512e6,
    });
    execFileSync('tar', ['-x', '-C', directory], { input });
    return await read(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Look for the file of the component that opens a sheet, or for the commit that removed it. */
function sheetQuery(root, commit, sheet) {
  const pattern = `(function|const|class) ${sheet}[^A-Za-z0-9_]`;
  const found = spawnSync(
    'git',
    ['-C', root, 'grep', '-lE', pattern, commit, '--', 'apps/mobile/src'],
    { encoding: 'utf8' },
  ).stdout;
  const files = found.split('\n').filter(Boolean);
  if (!files.length) return [`-G${pattern}`, commit, '--', 'apps/mobile/src'];
  return [commit, '--', ...files.map((file) => file.slice(commit.length + 1))];
}

/** Name the commit, and with it the pull request, that last changed what the problem is about. */
export function originOf(root, commit, problem) {
  const [, item, test] = /^\w+: (.+?) (?:is |names a missing test, (.+)$)/.exec(problem) ?? [];
  const sheet = /^sheet (\w+)$/.exec(item)?.[1];
  let query = [`-S'${item?.replace(/^root /, '')}'`, commit, '--', 'apps/mobile/src'];
  if (test) query = ['--diff-filter=D', commit, '--', test];
  const [, path] = / in (apps\/\S+)$/.exec(item) ?? [];
  if (path) query = [commit, '--', path];
  try {
    if (sheet) query = sheetQuery(root, commit, sheet);
    return git(root, 'log', '-1', '--format=%s', ...query).trim();
  } catch {
    // The search has a time limit. The warning is still right without a name.
    return '';
  }
}

/**
 * Separate the problems that fail this run from those that main already had. A run on main has no base
 * and fails for every mismatch, as a pull request of a stage does.
 */
export function judge(problems, { base, stage, known }) {
  const isKnown = (problem) => Boolean(base) && !stage && known.has(problem);
  return {
    failures: problems.filter((problem) => !isKnown(problem)),
    warnings: problems.filter(isKnown),
  };
}

/**
 * What the newest complete run on main up to `commit` had lost, each with the commit whose run lost it
 * first. A run without mobile tests, or one that failed before this check, has no such record.
 */
export async function mainLosses(
  commit,
  reader = createEvidenceReader({
    repository: process.env.GITHUB_REPOSITORY,
    token: process.env.GITHUB_TOKEN,
  }),
) {
  const finished = (await reader.mainRuns()).filter(
    (run) => run.status === 'completed' && reader.isAncestor(run.head_sha, commit),
  );
  for (const run of finished.slice(0, MAX_RUNS)) {
    const name = `ci-user-features-${run.id}-${run.run_attempt}`;
    const losses = await reader.artifact(run, name, LOSSES);
    if (losses) return new Map(Object.entries(losses));
  }
  return null;
}
