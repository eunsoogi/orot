import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import test from 'node:test';
import {
  IOS_COMPILE_WORKFLOW,
  compileInputsFrom,
  isBuildManifest,
  isCodegenSpec,
  isIosCompileInput,
} from '../ios-compile-inputs.mjs';
import { MAC_CHECK_EXCLUSIONS } from '../mac-check-exclusions.mjs';
import { checkoutFiles } from '../repository-files.mjs';
import { isHostInput } from '../swift-host-selection.mjs';

const files = checkoutFiles('.');
const inputs = compileInputsFrom(files);

// The rules before the exclusions (main c3a884867): whole trees, with nothing taken out of them.
const COMPILE_TREES = [
  'apps/mobile/ios/',
  'vendor/',
  '.github/actions/',
  'scripts/ci/',
  'scripts/nutrition-reference/',
];
const HOST_TREES = [
  'apps/mobile/ios/',
  'scripts/tests/',
  'scripts/ci/',
  '.github/actions/',
  '.github/workflows/',
];
const HOST_NAMES =
  /(?:^|\/)(?:Package\.swift|Package\.resolved|\.swift-version|\.xcode-version|\.tool-versions|\.nvmrc|\.swiftformat|\.swiftpm\/.*|.*\.xcconfig|.*\.swift)$/;
const within = (path, trees) => trees.some((tree) => path.startsWith(tree));
const compiledBefore = (path) =>
  within(path, COMPILE_TREES) ||
  within(path, inputs.localSwiftPackageSources) ||
  [IOS_COMPILE_WORKFLOW, 'apps/mobile/app.json'].includes(path) ||
  isBuildManifest(path) ||
  inputs.scriptInputs.has(path) ||
  isCodegenSpec(path, inputs.codegenDirectory);
const hostedBefore = (path) => within(path, HOST_TREES) || HOST_NAMES.test(path);
const excluded = (path) => within(path, MAC_CHECK_EXCLUSIONS);

/** Every tracked path, and new names beside each of them and in directories that do not exist. */
function paths() {
  const directories = new Set(['', 'new-top/', 'scripts/new/', 'apps/new/ios/']);
  for (const path of files.paths)
    for (let parent = dirname(path); parent !== '.'; parent = dirname(parent))
      directories.add(parent + '/');
  const names = [
    'new.mjs',
    'new.sh',
    'new.swift',
    'new.m',
    'new.json',
    'new',
    '.new',
    'new/new.rb',
  ];
  names.push('package.json', 'Podfile', 'Package.swift', '.nvmrc');
  const added = [...directories].flatMap((directory) => names.map((name) => directory + name));
  return { tracked: [...files.paths], added: added.filter((path) => !files.paths.has(path)) };
}

test('only the reviewed exclusions and proven test sources leave the previous rules', () => {
  const { tracked, added } = paths();
  assert.ok(tracked.length > 1000 && added.length > 1000);
  const dropped = { compile: new Set(), host: new Set() };
  for (const path of [...tracked, ...added]) {
    const [compile, host] = [isIosCompileInput(path, inputs), isHostInput(path)];
    if (compile !== compiledBefore(path)) {
      assert.equal(compile, false, 'added compile input: ' + path);
      assert.ok(excluded(path) || inputs.testTargetSources.has(path), path);
      dropped.compile.add(path);
    }
    if (host !== hostedBefore(path)) {
      assert.equal(host, false, 'added host input: ' + path);
      assert.ok(excluded(path), path);
      dropped.host.add(path);
    }
  }
  // Both narrowings are in effect, and only a file the project lists can be a proven test source.
  assert.ok(inputs.testTargetSources.size > 0);
  for (const path of inputs.testTargetSources) assert.ok(files.paths.has(path), path);
  for (const path of inputs.testTargetSources) assert.ok(dropped.compile.has(path), path);
  for (const path of tracked.filter(excluded)) assert.ok(dropped.compile.has(path), path);
  for (const path of MAC_CHECK_EXCLUSIONS.filter((entry) => !entry.endsWith('/')))
    assert.ok(dropped.host.has(path) && files.paths.has(path), path);
});
