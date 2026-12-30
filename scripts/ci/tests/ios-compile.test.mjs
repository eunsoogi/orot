import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IOS_COMPILE_WORKFLOW,
  isIosCompileInput,
  loadCompileInputs,
  selectIosCompile,
} from '../ios-compile-selection.mjs';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const prPayload = { pull_request: { base: { sha: BASE }, head: { sha: HEAD } } };
const diff = (paths) => () => paths.map((path) => 'M\0' + path + '\0').join('');
const inputs = loadCompileInputs();
const selectPr = (paths) => selectIosCompile('pull_request', prPayload, { runDiff: diff(paths) });

test('native sources, project, Pods and lockfiles select the compile', () => {
  for (const path of [
    'apps/mobile/ios/OrotMobile/MealPhotoDayPreview.swift',
    'apps/mobile/ios/OrotMobile/AppDelegate.mm',
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
    'apps/mobile/ios/Podfile',
    'apps/mobile/ios/Podfile.lock',
    'apps/mobile/package.json',
    'package.json',
    'pnpm-lock.yaml',
    'vendor/patches/react-native.patch',
    'scripts/ci/prepare-ios-pods.sh',
    '.github/actions/ios-native-toolchain/action.yml',
    IOS_COMPILE_WORKFLOW,
  ])
    assert.equal(selectPr([path]).compile, true, path);
});

test('script phase inputs and Codegen specs select the compile', () => {
  assert.ok(
    inputs.scriptInputs.has('apps/mobile/src/conversationTools/healthContextToolDefinition.ts'),
  );
  assert.ok(inputs.scriptInputs.has('scripts/nutrition-reference/bundle.mjs'));
  assert.equal(
    isIosCompileInput('apps/mobile/src/calendar/OrotScheduleTimelineNativeComponent.ts', inputs),
    true,
  );
  assert.equal(isIosCompileInput('apps/mobile/src/calendar/scheduleLayout.ts', inputs), false);
});

test('TypeScript-only and documentation pull requests pass without a Mac', () => {
  for (const paths of [
    ['apps/mobile/src/meal/MealScreen.tsx'],
    ['packages/domain/src/index.ts', 'docs/development.md'],
    ['apps/mobile/__tests__/App.test.tsx'],
  ]) {
    const selection = selectPr(paths);
    assert.equal(selection.compile, false, paths.join());
    assert.equal(selection.reason, 'no-native-inputs');
  }
});

test('main, manual and unknown comparisons always compile', () => {
  assert.equal(selectIosCompile('push', { before: BASE, after: HEAD }).compile, true);
  assert.equal(selectIosCompile('workflow_dispatch', {}).compile, true);
  const failing = () => {
    throw new Error('unavailable');
  };
  assert.deepEqual(selectIosCompile('pull_request', prPayload, { runDiff: failing }), {
    compile: true,
    reason: 'comparison-unavailable',
    paths: [],
  });
  assert.equal(selectIosCompile('pull_request', {}).compile, true);
});

test('editing the compile workflow keeps the policy tests selected', () => {
  const selection = selectChecksForPaths([IOS_COMPILE_WORKFLOW]);
  assert.equal(selection.all, false);
  assert.equal(selection.policy_tests, true);
});
