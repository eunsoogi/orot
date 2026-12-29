import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import {
  BASELINE_PATH,
  CHANGES_FOLDER,
  isRecord,
  itemProblems,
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
import { LIST_PATH, listEdits, parseList } from './user-feature-list.mjs';

// Tests run the command on a temporary repository.
const ROOT = process.env.CODE_SIZE_ROOT ?? fileURLToPath(new URL('../../', import.meta.url));
/** The rows of these tables are not code. Counting them would forbid a new text while code shrinks. */
const TABLES = new Set([BASELINE_PATH, LIST_PATH]);
/** Files that a tool writes, named exactly so that no other file is left out by its name. */
const LOCK_FILES = new Set([
  'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  'apps/mobile/ios/Podfile.lock',
  'packages/provider-openai/Package.resolved',
  'packages/provider-openai/ios-spike/ChatGPTOAuthSpike.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  'pnpm-lock.yaml',
  'scripts/quality/Gemfile.lock',
]);
const BINARY = /\.(?:png|ort|onnx)$/;
const TEST_FOLDER =
  /(?:^|\/)(?:tests?|Tests|__tests__|__mocks__|__fixtures__|fixtures|testSupport|test-support|e2e|\w+Tests|OrotTestSupport)\//;
const TEST_FILE = /\.(?:test|spec|bench)\.[^/]+$/;

const SCRIPT = /^\.[cm]?[jt]sx?$/;
const C_LIKE = /^\.(?:swift|mm?|h|hpp|cc?|cpp|strings|jsonc|clang-format|swiftformat)$/;
const HASH = /^\.(?:sh|rb|py|ya?ml|properties|env|gitignore|editorconfig|xcfilelist)$/;
const MARKUP = /^\.(?:xml|plist|storyboard|entitlements|xcprivacy|xcscheme|xcworkspacedata|md)$/;
/** Quoted text or sample code, or else a comment as the first group. */
const C_COMMENT = /"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'\\?.'|(\/\/.*|\/\*[\s\S]*?\*\/)/g;
const MARKUP_COMMENT =
  /^ *(`{3,}|~{3,})[\s\S]*?^ *\1|`[^`\n]+`|<!\[CDATA\[[\s\S]*?\]\]>|(?<comment><!--[\s\S]*?-->)/gm;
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

const USAGE =
  'Usage: code-size.mjs report | check [--base <commit>] [--pr <number>] | ' +
  'draft <feature-name> --pr <number> [--stage <issue>] [--reason "#<issue>: <text>"]';
const KEEP_TESTS = 'Never delete a test for this.';
const blank = (text) => text.replace(/\S/g, '');

/** Blank the comments of TypeScript or JavaScript: everything its parser finds between two tokens. */
function withoutScriptComments(text, path) {
  if (!/\/[/*]/.test(text)) return text;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  let [code, end] = ['', 0];
  const visit = (node) => {
    const parts = node.getChildren(file).filter((part) => !ts.isJSDoc(part));
    // A JSX comment is wrapped in braces: {/* reason */}
    const isEmpty = ts.isJsxExpression(node) && !node.expression;
    if (parts.length && !isEmpty) return parts.forEach(visit);
    const start = isEmpty ? node.end : node.getStart(file);
    code += blank(text.slice(end, start)) + text.slice(start, node.end);
    end = node.end;
  };
  visit(file);
  return code;
}

/**
 * Count lines that hold more than white space or a comment. `Format check` already requires the
 * formatted form of every maintained file, so joining lines by hand cannot lower the number.
 */
export function countCodeLines(text, path) {
  const extension = extname(path) || basename(path);
  let code = text;
  if (SCRIPT.test(extension)) code = withoutScriptComments(text, path);
  else if (C_LIKE.test(extension))
    code = text.replace(C_COMMENT, (match, comment) => (comment ? blank(match) : match));
  else if (MARKUP.test(extension))
    code = text.replace(MARKUP_COMMENT, (match, ...rest) =>
      rest.at(-1).comment ? blank(match) : match,
    );
  else if (HASH.test(extension) || HASH_NAMES.has(basename(path)))
    code = text.replace(/^[ \t]*#.*/gm, '');
  return code.split(/\r\n|\r|\n/).filter((line) => line.trim()).length;
}

/** Count the given files per area. `files` lists a checkout or a commit. */
export function measure(files, paths = files.paths) {
  const areas = new Map();
  for (const path of [...paths].sort()) {
    if (isRecord(path) || LOCK_FILES.has(path) || BINARY.test(path)) continue;
    if (files.symlinks.has(path)) continue;
    const source = files.readFile(path);
    const text = TABLES.has(path) ? source.replace(/^\| `.*/gm, '') : source;
    const area = areaOf(path);
    areas.set(area, (areas.get(area) ?? 0) + countCodeLines(text, path));
  }
  return new Map([...areas].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The sizes and the record of one state, or null without budgets. `draft` is not a record yet. */
function stateOf(files, areas, draft) {
  if (!files.paths.has(BASELINE_PATH)) return null;
  const records = [...files.paths].filter((path) => isRecord(path) && path !== draft).sort();
  return {
    areas,
    baseline: parseBaseline(files.readFile(BASELINE_PATH)),
    changes: records.map((path) => parseChange(path, files.readFile(path))),
    list: files.paths.has(LIST_PATH) ? parseList(files.readFile(LIST_PATH)) : null,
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
  const edits = listEdits(before.list, after.list);
  problems.push(...itemProblems(edits, change));
  const stated = (item) => (change?.items.has(item) ? `, ${change.items.get(item).reason}` : '');
  const notes = [
    ...[...(change?.rows ?? [])].map(
      ([area, { lines, reason }]) =>
        `${area}: ${lines > 0 ? `raised by ${lines}` : `lowered by ${-lines}`}, ${reason}`,
    ),
    ...[...edits].map(([item, edit]) => `${item}: ${edit}${stated(item)}`),
  ];
  const growth = total(after.areas) - total(before.areas);
  notes.push(`this pull request changes the total by ${growth} to ${total(after.areas)} lines.`);
  if (growth < 0 && !change?.stage)
    notes.push('a pull request of a #4907 stage records it: add "--stage <issue>" to the draft.');
  return [problems, notes];
}

/** Write the rows this pull request needs, keeping the reasons that its record already states. */
function draft(root, name, { base = 'origin/main', pull, stage, reason = `#0: ${UNSTATED}` }) {
  const path = `${CHANGES_FOLDER}${name}.md`;
  if (!isRecord(path) || !pull) throw new Error(USAGE);
  const { before, after: read } = compare(root, base);
  if (!before) return ['the base has no budgets yet.'];
  if (before.changes.some((change) => change.path === path))
    throw new Error(`${path} is the record of a merged pull request; choose another name`);
  const file = join(root, path);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const reasons = new Map(
    [...text.matchAll(/^\| *`([^`]+)` *\|[^|]+\| *(.+?) *\|\r?$/gm)].map((row) => row.slice(1)),
  );
  const after = read(path);
  const rows = neededRows(before, after, stage).map(([area, lines]) => [
    area,
    {
      lines,
      reason: reasons.get(area) ?? (lines < 0 ? `#${stage}: lowered to the new size` : reason),
    },
  ]);
  const items = [...listEdits(before.list, after.list)].map(([item, change]) => [
    item,
    { change, reason: reasons.get(item) ?? reason },
  ]);
  if (!rows.length && !items.length) return ['no area or item needs a record.'];
  mkdirSync(join(root, CHANGES_FOLDER), { recursive: true });
  const title = `${name[0].toUpperCase()}${name.slice(1).replaceAll('-', ' ')}`;
  writeFileSync(file, renderChange(title, { pull, stage, rows, items }));
  const size = `${rows.length} areas and ${items.length} items`;
  return [`${path} lists ${size}; replace every "#0: ${UNSTATED}" in it.`];
}

function main(argv) {
  const string = { type: 'string' };
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { base: string, pr: string, stage: string, reason: string },
  });
  const [command, name = ''] = positionals;
  if (command === 'report') {
    const files = checkoutFiles(ROOT);
    return [[], reportLines(stateOf(files, measure(files)))];
  }
  if (command === 'check') return check(ROOT, values.base, values.pr);
  if (command === 'draft') return [[], draft(ROOT, name, { ...values, pull: values.pr })];
  throw new Error(USAGE);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isReport = process.argv[2] === 'report';
  try {
    const [problems, notes] = main(process.argv.slice(2));
    if (problems.length) {
      problems.push(`${BASELINE_PATH} explains how to state a reason. ${KEEP_TESTS}`);
      process.exitCode = 1;
    }
    for (const line of [...problems, ...notes]) console.log(isReport ? line : `Code size: ${line}`);
  } catch (error) {
    // A record that cannot be read is the author's to correct, so a stack would only hide the line.
    console.log(`Code size: ${error.message}\nCode size: ${KEEP_TESTS}`);
    process.exitCode = 1;
  }
}
