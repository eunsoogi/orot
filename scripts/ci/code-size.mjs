import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  BASELINE_PATH,
  CHANGES_FOLDER,
  neededRows,
  parseBaseline,
  parseChange,
  pullRequestProblems,
  renderChange,
  reportLines,
  total,
  UNSTATED,
} from './code-size-budgets.mjs';
import { checkoutFiles, commitFiles, git } from './repository-files.mjs';
import { LIST_PATH } from './user-feature-list.mjs';

// Tests run the command on a temporary repository.
const ROOT = process.env.CODE_SIZE_ROOT ?? fileURLToPath(new URL('../../', import.meta.url));
/** Records written by checks. Counting them would forbid any new text or area while code shrinks. */
const RECORDS = new Set([BASELINE_PATH, LIST_PATH]);
const LOCK_FILE = /(?:^|\/)(?:pnpm-lock\.yaml|Podfile\.lock|Gemfile\.lock|Package\.resolved)$/;
const TEST_FOLDER =
  /(?:^|\/)(?:tests?|Tests|__tests__|__mocks__|__fixtures__|fixtures|testSupport|test-support|e2e|\w+Tests|OrotTestSupport)\//;
const TEST_FILE = /\.(?:test|spec|bench)\.[^/]+$/;

const C_LIKE =
  /^\.(?:[cm]?[jt]sx?|swift|mm?|h|hpp|cc?|cpp|strings|jsonc|clang-format|swiftformat)$/;
const HASH = /^\.(?:sh|rb|py|ya?ml|properties|env|gitignore|editorconfig|xcfilelist)$/;
const MARKUP = /^\.(?:xml|plist|storyboard|entitlements|xcprivacy|xcscheme|xcworkspacedata|md)$/;
const HASH_NAMES = new Set(['Podfile', 'Gemfile', '.gitattributes', '.xcode.env']);

/** One area per app source folder, package and top-level tree; tests are counted beside each. */
export function areaOf(path) {
  const [top, second, third, fourth, ...rest] = path.split('/');
  let area = top;
  if (top === 'packages' && third) area = `packages/${second}`;
  else if (top === 'apps' && third === 'src')
    area = rest.length ? `apps/mobile/src/${fourth}` : 'apps/mobile/src';
  else if (top === 'apps' && third === 'ios') area = 'apps/mobile/ios';
  else if (top === 'apps') area = 'apps/mobile';
  else if (!second) area = 'repository root';
  return TEST_FOLDER.test(path) || TEST_FILE.test(path) ? `${area} (tests)` : area;
}

/**
 * Count lines that hold more than white space or a comment. `Format check` already requires the
 * formatted form of every maintained file, so joining lines by hand cannot lower the number.
 */
export function countCodeLines(text, path) {
  const extension = extname(path) || basename(path);
  const [open, close] = MARKUP.test(extension) ? ['<!--', '-->'] : ['/*', '*/'];
  const blocks = MARKUP.test(extension) || C_LIKE.test(extension);
  const single = C_LIKE.test(extension)
    ? '//'
    : HASH.test(extension) || HASH_NAMES.has(basename(path))
      ? '#'
      : null;
  let inside = false;
  let count = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    // A JSX comment is wrapped in braces: {/* reason */}
    let rest = line.trim().replace(/^\{(?=\/\*)/, '');
    while (rest && (inside || (blocks && rest.startsWith(open)))) {
      const end = rest.indexOf(close, inside ? 0 : open.length);
      inside = end < 0;
      rest = inside
        ? ''
        : rest
            .slice(end + close.length)
            .trim()
            .replace(/^\}$/, '');
    }
    if (rest && !(single && rest.startsWith(single))) count += 1;
  }
  return count;
}

/** Count the given files per area. `files` lists a checkout or a commit. */
export function measure(files, paths = files.paths) {
  const areas = new Map();
  for (const path of [...paths].sort()) {
    if (RECORDS.has(path) || path.startsWith(CHANGES_FOLDER) || LOCK_FILE.test(path)) continue;
    if (files.symlinks.has(path)) continue;
    const text = files.readFile(path);
    if (text.includes('\0')) continue;
    const area = areaOf(path);
    areas.set(area, (areas.get(area) ?? 0) + countCodeLines(text, path));
  }
  return new Map([...areas].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The sizes and the record of one state, or null without budgets. `draft` is not a record yet. */
function stateOf(files, areas, draft) {
  if (!files.paths.has(BASELINE_PATH)) return null;
  const records = [...files.paths]
    .filter((path) => path.startsWith(CHANGES_FOLDER) && path !== draft)
    .sort();
  return {
    areas,
    baseline: parseBaseline(files.readFile(BASELINE_PATH)),
    changes: records.map((path) => parseChange(path, files.readFile(path))),
  };
}

/** Measure the commit a pull request merges onto by reading only the files that differ. */
export function compare(root, base) {
  const commit = git(root, 'merge-base', base, 'HEAD').trim();
  const [head, old] = [checkoutFiles(root), commitFiles(root, commit)];
  const differs = git(root, 'diff', '--name-only', '--no-renames', '-z', commit).split('\0');
  const changed = new Set([...differs, ...[...head.paths].filter((path) => !old.paths.has(path))]);
  const within = (files) => [...changed].filter((path) => files.paths.has(path));
  old.load(within(old));
  const areas = measure(head);
  const before = new Map(areas);
  for (const [area, lines] of measure(head, within(head)))
    before.set(area, before.get(area) - lines);
  for (const [area, lines] of measure(old, within(old)))
    before.set(area, (before.get(area) ?? 0) + lines);
  return { before: stateOf(old, before), after: (draft) => stateOf(head, areas, draft) };
}

function check(root, base, pull) {
  if (!base) {
    const files = checkoutFiles(root);
    const { areas, changes } = stateOf(files, measure(files));
    return [[], [`${total(areas)} lines; ${changes.length} records of budget changes are valid.`]];
  }
  const { before, after: read } = compare(root, base);
  const after = read();
  if (!before) return [[], [`${total(after.areas)} lines; the base has no budgets yet.`]];
  const { problems, change } = pullRequestProblems(before, after, pull);
  const notes = [...(change?.rows ?? [])].map(
    ([area, { lines, reason }]) =>
      `${area}: ${lines > 0 ? `raised by ${lines}` : `lowered by ${-lines}`}, ${reason}`,
  );
  const growth = total(after.areas) - total(before.areas);
  notes.push(`this pull request changes the total by ${growth} to ${total(after.areas)} lines.`);
  if (growth < 0 && !change?.stage)
    notes.push('a pull request of a #4907 stage records it: add "--stage <issue>" to the draft.');
  if (problems.length)
    problems.push(`${BASELINE_PATH} explains how to state a reason. Never delete a test for this.`);
  return [problems, notes];
}

/** Write the rows this pull request needs, keeping the reasons that its record already states. */
function draft(root, name, { base = 'origin/main', pull, stage }) {
  const path = `${CHANGES_FOLDER}${name}.md`;
  if (!/^[a-z][a-z-]+$/.test(name) || !pull)
    throw new Error('Usage: code-size.mjs draft <feature-name> --pr <number> [--stage <issue>]');
  const file = join(root, path);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const reasons = new Map(
    [...text.matchAll(/^\| `([^`]+)` \| [^|]+ \| ([^|]+) \|$/gm)].map((row) => row.slice(1)),
  );
  const { before, after } = compare(root, base);
  const needed = before ? neededRows(before, after(path), stage) : [];
  if (!needed.length) return ['no area needs a record.'];
  const reason = (area, lines) =>
    reasons.get(area) ?? (lines < 0 ? `#${stage}: lowered to the new size` : `#0: ${UNSTATED}`);
  const rows = new Map(
    needed.map(([area, lines]) => [area, { lines, reason: reason(area, lines) }]),
  );
  mkdirSync(join(root, CHANGES_FOLDER), { recursive: true });
  const title = `${name[0].toUpperCase()}${name.slice(1).replaceAll('-', ' ')}`;
  writeFileSync(file, renderChange(title, { pull, stage, rows }));
  return [`${path} lists ${rows.size} areas; replace every "#0: ${UNSTATED}" in it.`];
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { base: { type: 'string' }, pr: { type: 'string' }, stage: { type: 'string' } },
  });
  const [command, name = ''] = positionals;
  const { base, pr: pull, stage } = values;
  if (command === 'report') {
    const files = checkoutFiles(ROOT);
    console.log(reportLines(stateOf(files, measure(files))).join('\n'));
  } else if (command === 'check') {
    const [problems, notes] = check(ROOT, base, pull);
    for (const line of [...problems, ...notes]) console.log(`Code size: ${line}`);
    if (problems.length) process.exitCode = 1;
  } else if (command === 'draft') {
    for (const line of draft(ROOT, name, { base, pull, stage })) console.log(`Code size: ${line}`);
  } else throw new Error('Usage: code-size.mjs report | check [--base <commit>] | draft <name>');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
