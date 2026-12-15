import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  REQUIRED_CI_JOBS,
  REQUIRED_CI_JOB_WORKFLOW_PATH,
} from '../../release/ci-required-jobs.mjs';
import {
  IOS_COMPILE_CHECK,
  IOS_COMPILE_WORKFLOW,
  isIosCompileInput,
  loadCompileInputs,
  selectIosCompile,
} from '../ios-compile-selection.mjs';
import { selectChecksForPaths } from '../changed-paths-select.mjs';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = yaml.load(readFileSync(IOS_COMPILE_WORKFLOW, 'utf8'));
const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const prPayload = { pull_request: { base: { sha: BASE }, head: { sha: HEAD } } };
const diff = (paths) => () => paths.map((path) => 'M\0' + path + '\0').join('');
const inputs = loadCompileInputs();
const selectPr = (paths) => selectIosCompile('pull_request', prPayload, { runDiff: diff(paths) });

test('iOS app compile is a protected check owned by its own workflow', () => {
  assert.equal(IOS_COMPILE_CHECK, 'iOS app compile');
  assert.equal(IOS_COMPILE_WORKFLOW, '.github/workflows/ios-compile.yml');
  assert.ok(REQUIRED_CI_JOBS.includes(IOS_COMPILE_CHECK));
  assert.equal(REQUIRED_CI_JOB_WORKFLOW_PATH[IOS_COMPILE_CHECK], IOS_COMPILE_WORKFLOW);
  assert.equal(workflow.jobs.required.name, IOS_COMPILE_CHECK);
});

test('the workflow always reports the check for pull requests, main and manual runs', () => {
  assert.deepEqual(workflow.on.pull_request.types, ['opened', 'synchronize', 'reopened']);
  assert.equal(workflow.on.pull_request.paths, undefined);
  assert.equal(workflow.on.pull_request.branches, undefined);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.equal(workflow.on.push.paths, undefined);
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
});

test('only selected native changes allocate the pinned Mac compile', () => {
  const compile = workflow.jobs.device_compile;
  assert.equal(compile['runs-on'], 'xcode-27');
  assert.equal(compile.needs, 'selection');
  assert.equal(compile.if, "${{ needs.selection.outputs.compile == 'true' }}");
  assert.equal(compile.env.DEVELOPER_DIR, '/Applications/Xcode_27.2.app/Contents/Developer');
  const run = compile.steps.map((step) => step.run ?? '').join('\n');
  assert.match(run, /scripts\/ci\/compile-ios-app\.sh/);
  assert.equal(workflow.jobs.selection['runs-on'], 'ubuntu-24.04');
  assert.equal(workflow.jobs.required['runs-on'], 'ubuntu-24.04');
  const script = readFileSync('scripts/ci/compile-ios-app.sh', 'utf8');
  for (const flag of [
    '-sdk iphoneos',
    "-destination 'generic/platform=iOS'",
    '-configuration Release',
    'CODE_SIGNING_ALLOWED=NO',
    'SKIP_BUNDLING=1',
    'SWIFT_OPTIMIZATION_LEVEL=-Onone',
    'DEBUG_INFORMATION_FORMAT=dwarf',
  ])
    assert.ok(script.includes(flag), flag);
  assert.doesNotMatch(script, /simctl|iphonesimulator|xcodebuild test|-allowProvisioning/);
});

test('cancelled, timed-out or unallocated compiles cannot pass the protected check', () => {
  const required = workflow.jobs.required;
  assert.deepEqual(required.needs, ['selection', 'device_compile']);
  assert.equal(required.if, '${{ always() }}');
  assert.equal(required['continue-on-error'], undefined);
  const run = required.steps.at(-1).run;
  assert.match(run, /"\$SELECTION_RESULT" == 'success' && "\$SELECTION_COMPLETE" == 'true'/);
  assert.match(run, /\[\[ "\$COMPILE_RESULT" == 'success' \]\]/);
  assert.match(run, /"\$COMPILE_SELECTED" == 'false' && "\$COMPILE_RESULT" == 'skipped'/);
  assert.equal(workflow.jobs.device_compile['continue-on-error'], undefined);
});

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
