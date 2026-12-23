import assert from 'node:assert/strict';
import test from 'node:test';
import { compileInputsFrom } from '../ios-compile-inputs.mjs';
import { selectIosCompile } from '../ios-compile-selection.mjs';
import { PROJECT, SCHEME, listing, projectText, schemeText } from './fixtures/xcode-project.mjs';

const sha = (digit) => digit.repeat(40);
const payload = { pull_request: { base: { sha: sha('a') }, head: { sha: sha('b') } } };
const FILES = {
  [PROJECT]: projectText({ 'App/View.swift': ['App'] }),
  [SCHEME]: schemeText(),
  'package.json': JSON.stringify({ name: 'root' }),
  'apps/mobile/package.json': JSON.stringify({ name: '@orot/mobile' }),
  'packages/domain/package.json': JSON.stringify({ name: '@orot/domain' }),
  'apps/mobile/ios/Podfile': '',
  '.github/workflows/ios-compile.yml':
    'steps:\n  - run: bash scripts/ci/entry.sh\n  - run: node scripts/ci/entry.mjs\n' +
    '    env: { RUBYOPT: "-r${{ github.workspace }}/scripts/ci/entry.rb" }\n',
  'scripts/ci/entry.sh': '',
  'scripts/ci/entry.mjs': '',
  'scripts/ci/entry.rb': '',
};
/** Select for a change to one file while a reached tool has the given text. */
function select(tool, text, changed, extra = {}) {
  const inputs = compileInputsFrom(listing({ ...FILES, ...extra, [tool]: text }));
  const runDiff = () => `M\0${changed}\0`;
  return selectIosCompile('pull_request', payload, { inputs, runDiff });
}
const LAUNCH = "import { execSync, spawnSync } from 'node:child_process';\n";
const [SHELL, NODE, RUBY] = ['sh', 'mjs', 'rb'].map((end) => 'scripts/ci/entry.' + end);
const PODFILE = 'apps/mobile/ios/Podfile';
const WORKFLOW = '.github/workflows/ios-compile.yml';

// A helper whose name the text shows is an input, and an unrelated tool is still not.
for (const [tool, text, helper] of [
  [NODE, "await import('./helper.mjs');", 'helper.mjs'],
  [NODE, "require('./helper');", 'helper.js'],
  [NODE, LAUNCH + "spawnSync('node', [join(here, 'helper')]);", 'helper.js'],
  [NODE, LAUNCH + "const name = 'helper';\nspawnSync('bash', [name]);", 'helper'],
  [
    NODE,
    LAUNCH + "function run(file) { spawnSync('node', [file]); }\nrun('helper');",
    'helper.mjs',
  ],
  [NODE, LAUNCH + "execSync('bash scripts/ci/helper');", 'helper'],
  [RUBY, "require_relative 'helper'", 'helper.rb'],
  [RUBY, "require_relative('helper.rb')", 'helper.rb'],
  [PODFILE, "require_relative '../../../scripts/ci/helper'", 'helper.rb'],
  [SHELL, 'bash scripts/ci/helper', 'helper'],
  [SHELL, '"$dir/helper"', 'helper'],
  [SHELL, 'node "$dir/helper"', 'helper.js'],
  [SHELL, 'for kind in helper other; do name=$kind; . "$dir/$name.sh"; done', 'helper.sh'],
  [SHELL, 'for kind in other per; do name="hel$kind"; bash "$dir/$name"; done', 'helper'],
  [WORKFLOW, 'steps:\n  - run: |\n      cd scripts/ci\n      ./helper\n', 'helper'],
])
  test(`${tool} makes ${helper} an input: ${text.replace(LAUNCH, '')}`, () => {
    const path = 'scripts/ci/' + helper;
    // An empty file without an extension cannot be read as a program, so it is left out of the tree.
    const extra = helper.includes('.') ? { [path]: '' } : {};
    assert.equal(select(tool, text, path, extra).compile, true);
    if (helper.includes('.') && !text.includes('$name'))
      assert.deepEqual(select(tool, text, 'scripts/ci/unrelated.txt', extra), {
        compile: false,
        reason: 'no-native-inputs',
        paths: [],
      });
  });

// Everything whose name the text does not show selects the Mac for any change.
const UNRESOLVED = {
  [NODE]: [
    "await import('./' + name);",
    'await import(`./${name}`);',
    'await import(`./helper.mjs`);',
    'await import(name);',
    "require('./' + name);",
    "require('./missing');",
    "createRequire(import.meta.url)('./helper.cjs');",
    'new Worker(name);',
    "import value from '@orot/domain';",
    "import value from '#helper';",
    "readFileSync(join(here, name + '.json'));",
    LAUNCH + "spawnSync('node', [join(here, name + '.mjs')]);",
    LAUNCH + "spawnSync('node', [join(here, name)]);",
    LAUNCH + "spawnSync('bash', [['hel', 'per'].join('')]);",
    LAUNCH + "let name = 'helper';\nname = next();\nspawnSync('node', [name]);",
    LAUNCH + "function run(file) { spawnSync('node', [file]); }\nrun(pick());",
    LAUNCH + "export function run(file) { spawnSync('node', [file]); }",
    LAUNCH + "files.forEach((file) => spawnSync('node', [file]));",
    LAUNCH + 'spawnSync(process.argv[2]);',
    LAUNCH + 'execSync(\'bash "$name"\');',
    LAUNCH + 'execSync(command);',
    LAUNCH + 'run(spawnSync);',
    "import * as processes from 'node:child_process';\nprocesses.spawnSync(name);",
  ],
  [RUBY]: [
    'require_relative name',
    "require_relative 'missing'",
    "require_relative 'hel' + part",
    'require_relative "#{name}"',
    "require './helper'",
    'require File.join(__dir__, name)',
    "load 'scripts/ci/helper.rb'",
    'system("bash #{name}")',
    '`bash helper`',
  ],
  [PODFILE]: ["Pod::Executable.execute_command('node', [File.join(__dir__, name)])"],
  [SHELL]: [
    'bash "$dir/$script"',
    'script="$1"; "$dir/$script"',
    'bash "$dir/$(pick)"',
    'bash scripts/ci/*.sh',
    'source "$dir/$script"',
    'if true; then node "$script"; fi',
    'value=$(node "$script")',
    'cat <<END\n$(node "$script")\nEND',
    'list=(one $(node "$script"))',
    'case "$1" in\n  one) node "$script" ;;\nesac',
    'bash -c "$command"',
    'eval "$command"',
    'cat commands | bash',
    'find . -name "*.sh" | xargs bash',
    'find . -exec bash "$script" \\;',
    'trap \'bash "$script"\' EXIT',
    'node --import "$script" scripts/ci/entry.mjs',
    'unlisted-runner "$script"',
    'scripts/ci/run-command.sh step log -- "$script"',
    '"$@"',
    'echo "unclosed',
    'export NODE_OPTIONS="--import $dir/$script"',
  ],
  [WORKFLOW]: [
    'steps:\n  - run: ${{ inputs.command }}\n',
    'steps:\n  - run: bash "scripts/ci/${{ inputs.name }}"\n',
    'steps:\n  - run: >-\n      node\n      "$SCRIPT"\n',
    'steps:\n  - run: text\n    shell: node {0}\n',
    'env:\n  RUBYOPT: -r${{ inputs.helper }}\n',
  ],
};
for (const [tool, texts] of Object.entries(UNRESOLVED))
  test(`names that ${tool} does not show select the Mac for any change`, () => {
    for (const text of texts) {
      const { compile, reason } = select(tool, text, 'docs/guide.md');
      assert.deepEqual(
        { compile, reason },
        { compile: true, reason: 'compile-inputs-unresolved' },
        text,
      );
    }
  });

test('a reached tool in an unknown language or behind a link selects the Mac for any change', () => {
  for (const helper of ['helper', 'helper.py'])
    assert.equal(
      select(SHELL, `scripts/ci/${helper}`, 'docs/guide.md', { ['scripts/ci/' + helper]: '' })
        .reason,
      'compile-inputs-unresolved',
    );
  const files = listing(FILES, [SHELL]);
  assert.match(compileInputsFrom(files).tools.unresolved.join(), /symbolic link/);
});

test('a script phase that runs a computed name selects the Mac for any change', () => {
  const phase = (command) =>
    projectText(
      {},
      { objects: `X0 = {isa = PBXShellScriptBuildPhase; shellScript = "${command}"; };` },
    );
  const reason = (command) => select(PROJECT, phase(command), 'docs/guide.md').reason;
  assert.equal(reason('set -e\\nbash \\"$SRCROOT/$NAME\\"\\n'), 'compile-inputs-unresolved');
  assert.equal(reason('set -e\\nbash \\"$SRCROOT/build.sh\\"\\n'), 'no-native-inputs');
});

test('ordinary commands and data arguments stay resolved', () => {
  for (const [tool, text] of [
    [SHELL, 'out="$(mktemp -d)"\nif [[ -n "${1:-}" && "$1" != "--x" ]]; then rm -rf "$out"; fi'],
    [SHELL, 'xcodebuild -derivedDataPath "$1" ${flags[@]+"${flags[@]}"} | tee "$log"'],
    [
      SHELL,
      'root=$(cd "$(dirname "$0")/.." && pwd)\nexec "$NODE_BINARY" "$root/ci/entry.mjs" --check',
    ],
    [SHELL, 'if [[ $3 != \'--\' ]]; then exit 2; fi\nshift 3\n"$@" 2>&1 | tee log'],
    [
      SHELL,
      'WITH="$PODS/with-environment.sh"\nRUN="$PODS/run.sh"\n/bin/sh -c "\\"$WITH\\" \\"$RUN\\""',
    ],
    [SHELL, "python3 - \"$out\" <<'PY'\nprint('$x')\nPY"],
    [NODE, LAUNCH + "spawnSync('git', ['show', commit + ':' + path]);"],
    [
      NODE,
      LAUNCH +
        "const command = process.argv.slice(2);\nif (command[0] !== '--') stop();\nspawnSync(command[1], command.slice(2));",
    ],
    [RUBY, "require 'json'\n# load and system are only words here"],
  ])
    assert.equal(select(tool, text, 'docs/guide.md').compile, false, text);
});
