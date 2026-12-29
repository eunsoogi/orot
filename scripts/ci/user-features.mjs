import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkoutFiles } from './repository-files.mjs';
import {
  evidenceFindings,
  indexRecords,
  LIST_PATH,
  parseList,
  renderList,
  sourceProblems,
  updateList,
} from './user-feature-list.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = join(ROOT, 'apps/mobile/src');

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
export function declaredScreens() {
  const routes = unionMembers(join(SOURCE, 'routes/appNavigationRoute.ts'), 'AppNavigationRoute');
  const tabs = readFileSync(join(SOURCE, 'navigation/rootTabs.ts'), 'utf8');
  const files = checkoutFiles(ROOT);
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
async function catalogKeys() {
  const hooks = registerHooks({
    // The app omits extensions, which its bundler adds, and does not declare its module type.
    resolve: (specifier, context, next) => ({
      ...next(/^\.\.?\/[^.]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
      format: 'module-typescript',
    }),
  });
  try {
    const { ko } = await import(pathToFileURL(join(SOURCE, 'i18n/ko.ts')));
    return Object.keys(ko).sort();
  } finally {
    hooks.deregister();
  }
}

/**
 * Tell whether product code gives this test identifier to an element. Tests also draw stand-ins of
 * their own, and those are not features. A template such as `row-${id}` accounts for any ending.
 */
export function isProductAction(action, source) {
  const id = action.split(' › ')[2]?.match(/^#(.+)$/)?.[1];
  if (!id || source.includes(id)) return true;
  return [...id.matchAll(/[-_.]/g)].some(({ index }) =>
    source.includes(`${id.slice(0, index + 1)}\${`),
  );
}

function productSource() {
  const files = checkoutFiles(ROOT);
  return [...files.paths]
    .filter((path) => /^apps\/mobile\/(?:App\.tsx$|src\/.*\.tsx?$)/.test(path))
    .filter((path) => !/\/(?:__tests__|testSupport)\/|\.test\./.test(path))
    .map((path) => files.readFile(path))
    .join('\n');
}

function readRecords(directory) {
  const source = productSource();
  return readdirSync(directory, { recursive: true })
    .filter((path) => /(?:^|\/)features-\d+\.ndjson$/.test(path))
    .flatMap((path) => readFileSync(join(directory, path), 'utf8').trim().split('\n'))
    .map((line) => JSON.parse(line))
    .map((record) => ({
      ...record,
      actions: record.actions.filter((action) => isProductAction(action, source)),
    }));
}

async function main([command, directory, output]) {
  const path = join(ROOT, LIST_PATH);
  const text = readFileSync(path, 'utf8');
  const list = parseList(text);
  const exists = (test) => existsSync(join(ROOT, test));
  const declared = async () => ({ screens: declaredScreens(), texts: await catalogKeys() });
  if (command === 'check-source') {
    const problems = sourceProblems(list, await declared(), exists);
    for (const problem of problems) console.error(`User features: ${problem}`);
    if (problems.length) process.exitCode = 1;
    else console.log('User features: the list matches the screens and texts of the source.');
    return;
  }
  if (!['check-run', 'update'].includes(command) || !directory)
    throw new Error(
      'Usage: user-features.mjs check-source | check-run <records> [<new list>] | update <records>',
    );
  const listed = { screens: [...list.screens.keys()], texts: [...list.texts.keys()] };
  // The job that checks a test run has no installed dependencies to read the declarations with.
  const source = command === 'update' ? await declared() : listed;
  const evidence = indexRecords(readRecords(resolve(directory)), new Set(source.screens));
  if (!evidence.ran.size) throw new Error(`No test recorded its features in ${directory}`);
  if (command === 'update') {
    writeFileSync(path, renderList(text, updateList(list, source, evidence, exists)));
    return;
  }
  const { lost, news } = evidenceFindings(list, evidence);
  if (output) writeFileSync(output, renderList(text, updateList(list, source, evidence, exists)));
  for (const item of news) console.log(`User features: ${item}`);
  for (const item of lost) console.error(`User features: ${item}`);
  if (lost.length) process.exitCode = 1;
  console.log(
    `User features: ${evidence.ran.size} test files ran, ${lost.length} items lost, ${news.length} not listed yet.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
