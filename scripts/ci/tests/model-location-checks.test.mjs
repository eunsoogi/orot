import assert from 'node:assert/strict';
import test from 'node:test';
import { modelLocationChecks, modelLocationInventory } from '../model-location-checks.mjs';
import {
  adapterHandling,
  consentChecks,
  remainingDifferences,
} from '../reviewed-model-location-checks.mjs';

const feature = 'apps/mobile/src/newFeature/service.ts';

test('every decision from the location of the model is reviewed, with no stale entry', () => {
  const reviewed = {};
  // One file can hold a consent check and an adapter detail.
  for (const group of [remainingDifferences, consentChecks, adapterHandling])
    for (const [path, count] of Object.entries(group))
      reviewed[path] = (reviewed[path] ?? 0) + count;
  assert.deepEqual(modelLocationInventory(), Object.fromEntries(Object.entries(reviewed).sort()));
});

test('new code cannot choose behavior from the location of the model unnoticed', () => {
  for (const code of [
    'if (execution.remoteProcessing) return refuse();',
    'if (!options.workflow.execution?.remoteProcessing) save();',
    'const rounds = selected.remoteProcessing ? 8 : 12;',
    'const tools = remoteProcessing && webTools;',
    "if (option.privacyBoundary === 'on-device') offerSave();",
    "if (boundary !== 'selected-context-remote') offerSave();",
    "if (provider.capabilities.processing === 'remote') hide();",
    "if (provider['capabilities']['processing'] === where) hide();",
    "switch (boundary) { case 'on-device': return save(); }",
    'if (isOnDeviceAppDataProvider(choice.providerId)) stage();',
    "if (providerProcessingLocation(capabilities) === 'on-device') stage();",
    'if (selection.providerId === APPLE_PROVIDER_ID) stage();',
    'const cloud = selected.remoteProcessing; if (cloud) refuse();',
    'const { remoteProcessing: cloud } = execution; return cloud ? a : b;',
    'function prompt(remote: boolean) { return remote ? short : full; }',
  ])
    assert.equal(modelLocationChecks(feature, code), 1, code);
});

test('passing the location on, or an ordinary busy flag, is not a decision', () => {
  for (const code of [
    'run({ remoteProcessing: execution.remoteProcessing });',
    'const { processing } = state; if (processing) showProgress();',
    'type Boundary = { privacyBoundary: "on-device" };',
    "const option = { privacyBoundary: 'selected-context-remote' };",
    'if (provider.capabilities.streaming) stream();',
  ])
    assert.equal(modelLocationChecks(feature, code), 0, code);
});
