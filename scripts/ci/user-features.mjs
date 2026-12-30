import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkoutFiles, commitFiles, git } from './repository-files.mjs';
import { judge, LOSSES, mainLosses, originOf, ownStage, withCommit } from './user-feature-base.mjs';
import {
  evidenceFindings,
  indexRecords,
  LIST_PATH,
  parseList,
  renderList,
  sourceProblems,
  updateList,
} from './user-feature-list.mjs';

// Tests run the command on a temporary repository.
const ROOT = process.env.USER_FEATURES_ROOT ?? fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = 'apps/mobile/src';

/** Expand a union of string literals, following named types into the files they come from. */
export function unionMembers(path, name) {
  // The job that checks a test run has no installed dependencies and never gets here.
  const ts = createRequire(import.meta.url)('typescript');
  const { statements } = ts.createSourceFile(path, readFileSync(path, 'utf8'), 99);
  const alias = statements.find(
    (node) => ts.isTypeAliasDeclaration(node) && node.name.text === name,
  );
  if (!alias) {
    const from = statements.find(
      (node) =>
        ts.isImportDeclaration(node) &&
        node.importClause?.namedBindings?.elements?.some((entry) => entry.name.text === name),
    );
    if (!from) throw new Error(`${name} is not declared in ${path}`);
    const target = resolve(dirname(path), from.moduleSpecifier.text);
    return unionMembers(['.ts', '.tsx'].map((end) => target + end).find(existsSync), name);
  }
  const expand = (node) => {
    if (ts.isUnionTypeNode(node)) return node.types.flatMap(expand);
    if (ts.isLiteralTypeNode(node)) return [node.literal.text];
    if (ts.isTypeReferenceNode(node)) return unionMembers(path, node.typeName.text);
    if (ts.isTemplateLiteralTypeNode(node))
      return node.templateSpans.reduce(
        (heads, span) =>
          heads.flatMap((head) => expand(span.type).map((item) => head + item + span.literal.text)),
        [node.head.text],
      );
    throw new Error(`${name} in ${path} is not a union of names`);
  };
  return expand(alias.type);
}

/** Every route, root tab and sheet that the app source declares. */
export function declaredScreens(root = ROOT) {
  const source = join(root, SOURCE);
  const routes = unionMembers(join(source, 'routes/appNavigationRoute.ts'), 'AppNavigationRoute');
  const tabs = readFileSync(join(source, 'navigation/rootTabs.ts'), 'utf8');
  const files = checkoutFiles(root);
  const sheets = [...files.paths]
    .filter((path) => /^apps\/mobile\/src\/.*\.tsx$/.test(path))
    .filter((path) => !/\/(?:__tests__|testSupport)\/|\.test\.|\/NavigationModal\.tsx$/.test(path))
    .filter((path) => /<(?:Navigation)?Modal\b/.test(files.readFile(path)))
    .map((path) => `sheet ${path.split('/').at(-1).replace('.tsx', '')}`);
  return [
    ...routes.filter((name) => name !== 'root'),
    ...[...tabs.matchAll(/^ {4}id: '(\w+)'/gm)].map(([, id]) => `root ${id}`),
    ...sheets,
  ].sort();
}

/** Load the text catalog itself, because it is assembled from about ninety files. */
async function catalogKeys(root) {
  const hooks = registerHooks({
    // The app omits extensions, which its bundler adds, and does not declare its module type.
    resolve: (specifier, context, next) => ({
      ...next(/^\.\.?\/[^.]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
      format: 'module-typescript',
    }),
  });
  try {
    const { ko } = await import(pathToFileURL(join(root, SOURCE, 'i18n/ko.ts')));
    return Object.keys(ko).sort();
  } finally {
    hooks.deregister();
  }
}

/**
 * Build a function that names an action by the identifier in product code. A row identifier such as
 * `meal-row-${id}` becomes `#meal-row-*`, because its ending belongs to one record. The function
 * returns null for an identifier that only a test uses: its stand-ins are not features.
 */
export function createActionResolver(source) {
  const literals = new Set([...source.matchAll(/(['"])([\w:.-]+)\1/g)].map(([, , id]) => id));
  const templates = [...source.matchAll(/`([\w.-]{3,}[-_.:])\$\{[^`]*`/g)]
    .map(([template, start]) => {
      const end = /\}([\w:.-]*)`$/.exec(template)?.[1] ?? '';
      return { start, end, name: `#${start}*${end}` };
    })
    .sort((a, b) => b.start.length + b.end.length - (a.start.length + a.end.length));
  // A single word is also ordinary text of the source, so it must be written as an identifier there.
  const isWritten = (id) =>
    /\W/.test(id)
      ? literals.has(id)
      : ['="', ": '"].some((use) => source.includes(`estID${use}${id}`));
  const resolveId = (id) => {
    if (isWritten(id) || source.includes(`}${id}\``)) return `#${id}`;
    // The recorder already drops an ending that holds digits.
    const matches = ({ start, end }) =>
      (id.startsWith(start) && id.endsWith(end)) || (!end && start.slice(0, -1) === id);
    // Some code joins the name to a record key with a plus sign.
    return templates.find(matches)?.name ?? (source.includes(`${id}-' +`) ? `#${id}-*` : null);
  };
  const resolved = new Map();
  return (action) => {
    const id = /^.+? › \w+ › #(.+)$/.exec(action)?.[1];
    if (!id) return action;
    if (!resolved.has(id)) resolved.set(id, resolveId(id));
    return resolved.get(id) && action.slice(0, -id.length - 1) + resolved.get(id);
  };
}

function productSource() {
  const files = checkoutFiles(ROOT);
  return [...files.paths]
    .filter((path) => /^apps\/mobile\/(?:App\.tsx$|src\/.*\.tsx?$)/.test(path))
    .filter((path) => !/\/(?:__tests__|testSupport)\/|\.test\./.test(path))
    .map((path) => files.readFile(path))
    .join('\n');
}

/** Read the records of a run. A job that ran again replaces the folder of its earlier attempt. */
export function readRecords(directory, resolveAction) {
  const latest = new Map();
  const files = readdirSync(directory, { recursive: true })
    .map((path) => {
      const [, lane = '', attempt = 0] = /^([^/]+)-(\d+)\//.exec(path) ?? [];
      return { path, lane, attempt: Number(attempt) };
    })
    .filter(({ path }) => /(?:^|\/)features-\d+\.ndjson$/.test(path));
  for (const { lane, attempt } of files) latest.set(lane, Math.max(attempt, latest.get(lane) ?? 0));
  return files
    .filter(({ lane, attempt }) => attempt === latest.get(lane))
    .flatMap(({ path }) => readFileSync(join(directory, path), 'utf8').trim().split('\n'))
    .map((line) => JSON.parse(line))
    .map((record) => ({
      ...record,
      actions: [...new Set(record.actions.map(resolveAction))].filter(Boolean),
    }));
}

const declared = async (root) => ({
  screens: declaredScreens(root),
  texts: await catalogKeys(root),
});

/** Print the problems, name where those of main come from, and fail for the others. */
function report(problems, { base, stage, known, origin }) {
  const { failures, warnings } = judge(problems, { base, stage, known });
  const from = (problem) => {
    const name = (known.has(problem) || !base) && origin(problem);
    return name ? `${problem} (since "${name}")` : problem;
  };
  for (const problem of warnings)
    console.log(`::warning::User features: main already has this mismatch: ${from(problem)}`);
  for (const problem of failures) console.error(`User features: ${from(problem)}`);
  if (failures.length) process.exitCode = 1;
}

/** Compare the list with the source; `base` is the commit that a pull request merges onto. */
async function checkSource(base) {
  const problemsOf = async (root, exists) =>
    sourceProblems(
      parseList(readFileSync(join(root, LIST_PATH), 'utf8')),
      await declared(root),
      exists,
    );
  const problems = await problemsOf(ROOT, (test) => existsSync(join(ROOT, test)));
  if (!problems.length)
    return console.log('User features: the list matches the screens and texts of the source.');
  let known = new Set();
  const old = base && commitFiles(ROOT, base).paths;
  if (old?.has(LIST_PATH))
    known = new Set(
      await withCommit(ROOT, base, [SOURCE, LIST_PATH], (root) =>
        problemsOf(root, (test) => old.has(test)),
      ),
    );
  const origin = (problem) => originOf(ROOT, base ?? 'HEAD', problem);
  report(problems, { base, stage: base && ownStage(ROOT, base), known, origin });
}

/** Compare the list with a test run, and keep what it lost for the pull requests that follow. */
async function checkRun(list, text, evidence, { base, next, output }) {
  const { lost, news } = evidenceFindings(list, evidence);
  for (const item of news) console.log(`User features: ${item}`);
  const known =
    (process.env.GITHUB_TOKEN &&
      (await mainLosses(git(ROOT, 'rev-parse', base ?? 'HEAD').trim()).catch((error) =>
        console.log(`User features: cannot read the last run on main: ${error.message}`),
      ))) ||
    new Map();
  const subject = git(ROOT, 'log', '-1', '--format=%s').trim();
  const origin = (problem) => known.get(problem) ?? subject;
  if (output) {
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, 'user-features.md'), renderList(text, next));
    const losses = Object.fromEntries(lost.map((problem) => [problem, origin(problem)]));
    writeFileSync(join(output, LOSSES), JSON.stringify(losses, null, 2));
  }
  report(lost, { base, stage: base && ownStage(ROOT, base), known, origin });
  console.log(
    `User features: ${evidence.ran.size} test files ran, ${lost.length} items lost, ${news.length} not listed yet.`,
  );
}

async function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { base: { type: 'string' } },
  });
  const [command, directory, output] = positionals;
  const base = values.base && git(ROOT, 'merge-base', values.base, 'HEAD').trim();
  if (command === 'check-source') return checkSource(base);
  if (!['check-run', 'update'].includes(command) || !directory)
    throw new Error(
      'Usage: user-features.mjs check-source [--base <commit>] | update <records> | ' +
        'check-run <records> [<output folder>] [--base <commit>]',
    );
  const path = join(ROOT, LIST_PATH);
  const text = readFileSync(path, 'utf8');
  const list = parseList(text);
  const listed = { screens: [...list.screens.keys()], texts: [...list.texts.keys()] };
  // The job that checks a test run has no installed dependencies to read the declarations with.
  const source = command === 'update' ? await declared(ROOT) : listed;
  const records = readRecords(resolve(directory), createActionResolver(productSource()));
  const evidence = indexRecords(records, new Set(source.screens));
  if (!evidence.ran.size) throw new Error(`No test recorded its features in ${directory}`);
  const next = updateList(list, source, evidence, (test) => existsSync(join(ROOT, test)));
  if (command === 'check-run') return checkRun(list, text, evidence, { base, next, output });
  writeFileSync(path, renderList(text, next));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
