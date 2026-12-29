import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const BUDGET_PATH = 'docs/code-size-budgets.md';
/** Records written by checks. Counting them would forbid any new text or area while code shrinks. */
const RECORDS = new Set([BUDGET_PATH, 'docs/user-features.md']);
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

export function measure(root = ROOT) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 26 });
  const areas = new Map();
  for (const path of files.toString('utf8').split('\0').filter(Boolean)) {
    if (RECORDS.has(path) || LOCK_FILE.test(path)) continue;
    let bytes;
    try {
      bytes = readFileSync(join(root, path));
    } catch (error) {
      // An unstaged deletion is still in the index.
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (bytes.includes(0)) continue;
    const area = areaOf(path);
    areas.set(area, (areas.get(area) ?? 0) + countCodeLines(bytes.toString('utf8'), path));
  }
  return new Map([...areas].sort(([a], [b]) => (a < b ? -1 : 1)));
}

const total = (areas) => [...areas.values()].reduce((sum, lines) => sum + lines, 0);

export function parseBudgets(source) {
  const rows = [...source.matchAll(/^\| `([^`]+)` \| +(\d+) \|$/gm)];
  const budgets = new Map(rows.map(([, area, lines]) => [area, Number(lines)]));
  if (!rows.length || budgets.size !== rows.length)
    throw new Error(`${BUDGET_PATH} has no budget or lists an area twice`);
  return budgets;
}

/** Budgets only go down. A new area is allowed when the sum of all budgets does not grow. */
export function budgetProblems(areas, budgets, previous) {
  const problems = [];
  for (const [area, lines] of areas) {
    if (!budgets.has(area)) problems.push(`${area}: ${lines} lines without a budget`);
    else if (lines > budgets.get(area))
      problems.push(
        `${area}: ${lines} lines exceed the budget of ${budgets.get(area)} by ${lines - budgets.get(area)}`,
      );
  }
  if (!previous) return problems;
  for (const [area, lines] of budgets)
    if (previous.has(area) && lines > previous.get(area))
      problems.push(`${area}: the budget rose from ${previous.get(area)} to ${lines}`);
  if (total(budgets) > total(previous))
    problems.push(`all areas: the budgets rose from ${total(previous)} to ${total(budgets)}`);
  return problems;
}

export function renderBudgets(areas, source) {
  const rows = [...areas].map(([area, lines]) => `| \`${area}\` | ${lines} |`);
  const table = ['| Area | Lines |', '| --- | ---: |', ...rows].join('\n');
  return `${source.slice(0, source.indexOf('| Area |'))}${table}\n`;
}

/** The budgets of the base commit, or null before the first budget was merged. */
function budgetsAt(base) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (!git('ls-tree', '--name-only', base, '--', BUDGET_PATH)) return null;
  return parseBudgets(git('show', `${base}:${BUDGET_PATH}`));
}

function main([command, option, base]) {
  const areas = measure();
  const path = join(ROOT, BUDGET_PATH);
  if (command === 'report') {
    for (const [area, lines] of areas) console.log(`${String(lines).padStart(8)}  ${area}`);
    console.log(`${String(total(areas)).padStart(8)}  all ${areas.size} areas`);
  } else if (command === 'write') {
    writeFileSync(path, renderBudgets(areas, readFileSync(path, 'utf8')));
  } else if (command === 'check' && (!option || (option === '--base' && base))) {
    const budgets = parseBudgets(readFileSync(path, 'utf8'));
    const problems = budgetProblems(areas, budgets, base ? budgetsAt(base) : null);
    for (const problem of problems) console.error(`Code size: ${problem}`);
    if (problems.length) process.exitCode = 1;
    else console.log(`Code size: ${total(areas)} lines; every area is within its budget.`);
  } else throw new Error('Usage: code-size.mjs report | write | check [--base <commit>]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
