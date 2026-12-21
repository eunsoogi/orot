import assert from 'node:assert/strict';
import test from 'node:test';
import { selectIosCompile } from '../ios-compile-selection.mjs';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const prPayload = { pull_request: { base: { sha: BASE }, head: { sha: HEAD } } };
const record = (status, ...paths) => [status, ...paths].join('\0') + '\0';
const selectPr = (...records) =>
  selectIosCompile('pull_request', prPayload, { runDiff: () => records.join('') });

// Each change kind reaches the selector as a git name-status record.
function changeKinds(path) {
  const renamed = path.replace(/(\.[^./]+)$/, 'Renamed$1');
  return {
    modified: record('M', path),
    deleted: record('D', path),
    renamed: record('R100', path, renamed),
  };
}

// The nutrition database script phase imports this TypeScript module through database.mjs and refine.mjs.
const SCRIPT_PHASE_IMPORT = 'apps/mobile/src/nutritionReference/foodSearchName.ts';

for (const [kind, change] of Object.entries(changeKinds(SCRIPT_PHASE_IMPORT))) {
  test(`a ${kind} module imported by an app script phase allocates the Mac compile`, () => {
    const selection = selectPr(change);
    assert.equal(selection.compile, true);
    assert.equal(selection.reason, 'native-inputs-changed');
  });
}

for (const [kind, change] of Object.entries(changeKinds('packages/domain/package.json'))) {
  test(`a ${kind} workspace package manifest allocates the Mac compile`, () => {
    assert.equal(selectPr(change).compile, true);
  });
}

test('every module the nutrition and descriptor script phases load selects the compile', () => {
  for (const path of [
    'scripts/nutrition-reference/database.mjs',
    'scripts/nutrition-reference/refine.mjs',
    'scripts/nutrition-reference/csv.mjs',
    'scripts/nutrition-reference/sources.mjs',
    'apps/mobile/src/nutritionReference/nutritionReferenceManifest.json',
    'apps/mobile/src/conversationTools/healthContextToolDefinition.ts',
    'apps/mobile/src/healthEvidence/healthContext/numericRequest.ts',
    'apps/mobile/src/aiFeatures/integration/publicSearchToolDefinitions.ts',
    'packages/agent-runtime/src/multiAgent/guidedSchema.ts',
  ])
    assert.equal(selectPr(record('M', path)).compile, true, path);
});

test('package, Pods and Swift package manifests select the compile wherever they are', () => {
  for (const path of [
    'packages/storage/package.json',
    'apps/mobile/eslint/eslint-plugin-orot-design/package.json',
    'apps/mobile/ios/Podfile.lock',
    'vendor/onnxruntime-swift-package-manager/Package.swift',
  ])
    assert.equal(selectPr(record('M', path)).compile, true, path);
});

test('local Swift package sources select the compile while JS and Swift tests do not', () => {
  assert.equal(
    selectPr(
      record('M', 'packages/provider-openai/Sources/OpenAIProvider/ChatGPTResponsesTypes.swift'),
    ).compile,
    true,
  );
  for (const path of [
    'packages/provider-openai/src/provider.ts',
    'packages/provider-openai/Tests/OpenAIProviderTests/ChatGPTResponsesClientTests.swift',
  ])
    assert.equal(selectPr(record('M', path)).compile, false, path);
});

test('ordinary application TypeScript still skips the Mac compile', () => {
  for (const path of [
    'apps/mobile/src/nutritionReference/americanoReferenceSearch.ts',
    'packages/domain/src/index.ts',
  ])
    for (const change of Object.values(changeKinds(path)))
      assert.equal(selectPr(change).compile, false, change);
});
