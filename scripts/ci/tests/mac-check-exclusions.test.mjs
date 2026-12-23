import assert from 'node:assert/strict';
import test from 'node:test';
import { isIosCompileInput, loadCompileInputs } from '../ios-compile-inputs.mjs';
import { MAC_CHECK_EXCLUSIONS } from '../mac-check-exclusions.mjs';
import { checkoutFiles } from '../repository-files.mjs';
import { isHostInput } from '../swift-host-selection.mjs';
import {
  macCheckTools,
  mentionFinder,
  namedTools,
  toolTexts,
} from './support/mac-check-mentions.mjs';
import { ENCLOSING, GUARDS } from './support/reviewed-mac-check-mentions.mjs';

const files = checkoutFiles('.');
const inputs = loadCompileInputs('.');
const tools = macCheckTools(files, (path) => isIosCompileInput(path, inputs) || isHostInput(path));
const units = new Map(tools.map((path) => [path, toolTexts(path, files.readFile(path))]));
const finder = ({ pattern, directory }) => mentionFinder(pattern, files, directory);
const guards = [...Object.values(GUARDS), ENCLOSING].map((guard) => ({
  reviewed: guard.reviewed,
  find: finder(guard),
}));

/** Tools whose mentions of an excluded file differ from the reviewed ones. */
function unreviewed({ reviewed, find }, texts = units) {
  const found = [...texts].filter(([path, text]) => {
    const words = find(text);
    return words.join(' ') !== (reviewed[path] ?? []).join(' ');
  });
  return found.map(([path]) => path);
}

test('no Mac check tool mentions an excluded file or an enclosing directory without review', () => {
  assert.deepEqual(Object.keys(GUARDS), [...MAC_CHECK_EXCLUSIONS], 'every exclusion has a guard');
  const hint =
    'If the tool runs or reads the excluded file, remove the exclusion from mac-check-exclusions.mjs. ' +
    'If the words are unrelated, add them to support/reviewed-mac-check-mentions.mjs.';
  for (const guard of guards) {
    assert.deepEqual(unreviewed(guard), [], hint);
    for (const path of Object.keys(guard.reviewed))
      assert.ok(units.has(path), 'stale row: ' + path);
  }
});

test('the compile workflow and the host reach no tool that uses an excluded file', () => {
  const workflow = files.readFile('.github/workflows/unit-test.yml');
  const host = /^ {2}host_regressions:\n(?: {4}.*\n|\s*\n)+/m.exec(workflow)?.[0];
  assert.match(host, /native-swift-regressions-host\.sh/);
  const reached = namedTools(units, [
    units.get('.github/workflows/ios-compile.yml'),
    units.get('apps/mobile/ios/Podfile'),
    units.get('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj'),
    [host],
    ...tools.filter((path) => path.startsWith('scripts/tests/')).map((path) => units.get(path)),
  ]);
  for (const path of [
    'scripts/ci/compile-ios-app.sh',
    'scripts/ci/verify-toolchain.sh',
    'scripts/ci/warning-marker-scanner.mjs',
    'scripts/ci/cocoapods-null-byte-diagnostic.rb',
    'scripts/ci/select-changed-paths.mjs',
    '.github/actions/ios-onnx-artifact-cache/action.yml',
  ])
    assert.ok(reached.has(path), path);
  for (const { users } of Object.values(GUARDS))
    for (const path of users) {
      assert.ok(units.has(path), 'stale user: ' + path);
      assert.equal(reached.has(path), false, path + ' uses an excluded file');
    }
});

// One planted line per way of showing the name or a directory, in the languages the tools use.
const SHELL = 'scripts/ci/verify-toolchain.sh';
const NODE = 'scripts/ci/warning-marker-scanner.mjs';
const RUBY = 'scripts/ci/cocoapods-null-byte-diagnostic.rb';
const PLANTED = [
  ...[
    'reviewed-screen-observers',
    'reviewed-model-location-checks',
    'mobile-direct-reader-inventory',
  ].flatMap((name) => [
    [SHELL, `node "$here/${name}.mjs"`],
    [SHELL, `cat scripts/ci/${name}.mjs`],
    [NODE, `import './${name}.mjs';`],
    [NODE, `const list = await import(\`./${name}\${extension}\`);`],
    [NODE, `readFileSync(join(here, '${name}' + suffix));`],
    [RUBY, `File.read(File.join(__dir__, "${name}.mjs"))`],
    ['.github/actions/ios-host-bootstrap/action.yml', `    - run: node scripts/ci/${name}.mjs`],
    ['scripts/tests/native-swift-regressions-host.sh', `node "$root/scripts/ci/${name}.mjs"`],
  ]),
  [SHELL, 'node "$here/reviewed-$kind.mjs"'],
  [NODE, "import(new URL('./reviewed-' + kind + '.mjs', import.meta.url));"],
  [SHELL, 'node "$here/mobile-direct-$kind.mjs"'],
  [SHELL, 'bash "$here/tests/$kind"'],
  [SHELL, 'cd "$here" && cp -R tests "$RUNNER_TEMP"'],
  [SHELL, 'for f in scripts/ci/tests/fixtures/*.mjs; do node "$f"; done'],
  [SHELL, 'find "$here" -name xcode-project.mjs'],
  [NODE, "import { PROJECT } from './tests/fixtures/xcode-project.mjs';"],
  [NODE, "readFileSync(join(here, 'tests', 'fixtures', pick()));"],
  [NODE, "readdirSync(new URL('tests/', import.meta.url));"],
  [NODE, 'readFileSync(`${here}/tests/${name}`);'],
  [RUBY, 'Dir[File.join(__dir__, "tests", "*.rb")].each { |f| require f }'],
  ['apps/mobile/ios/Podfile', "load File.join(__dir__, '../../../scripts/ci/tests', helper)"],
  ['scripts/tests/native-swift-regressions-host.sh', 'node "$here/../ci/tests/$helper"'],
  // The enclosing directories hold every exclusion.
  [SHELL, 'cat scripts/ci/*.mjs'],
  [SHELL, 'node "$root/scripts/ci/$kind"'],
  [NODE, "readdirSync(join(root, 'scripts', 'ci'));"],
  [RUBY, 'Dir.glob("scripts/**/*.mjs")'],
  ['scripts/tests/native-swift-regressions-host.sh', 'cp -R "$here/../ci" "$copy"'],
];

test('a planted reference to an excluded file by name or directory fails the guard', () => {
  for (const [path, line] of PLANTED) {
    const planted = new Map([[path, toolTexts(path, files.readFile(path) + '\n' + line + '\n')]]);
    assert.ok(
      guards.some((guard) => unreviewed(guard, planted).length),
      `${path}: ${line}`,
    );
  }
  const unrelated = new Map([[SHELL, toolTexts(SHELL, files.readFile(SHELL) + '\necho ready\n')]]);
  for (const guard of guards) assert.deepEqual(unreviewed(guard, unrelated), []);
});
