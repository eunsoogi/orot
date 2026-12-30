import assert from 'node:assert/strict';
import test from 'node:test';
import { iosTestInventory } from '../ios-test-inventory.mjs';

test('separate Core and Speech runners cover every registered boundary without duplication or silent subsets', () => {
  // Target boundaries stop dependent UI work while preserving the full original inventory.
  // Root navigation runs in Core; blood-pressure speech stays explicitly selectable on Duo.
  for (const [profile, integrationCount, uiCount] of [
    ['core', 179, 19],
    ['speech', 6, 1],
  ]) {
    const all = iosTestInventory(profile);
    const integration = iosTestInventory(profile, 'integration');
    const ui = iosTestInventory(profile, 'ui');
    assert.equal(integration.length, integrationCount);
    assert.equal(ui.length, uiCount);
    const remaining =
      profile === 'speech'
        ? iosTestInventory(profile, 'journey').slice(1)
        : [
            ...iosTestInventory(profile, 'isolation'),
            ...iosTestInventory(profile, 'recording-persistence'),
            ...iosTestInventory(profile, 'state-persistence'),
            ...iosTestInventory(profile, 'encounter-review-persistence'),
          ];
    assert.deepEqual([...integration, ...ui, ...remaining].sort(), [...all].sort());
    assert.equal(new Set([...integration, ...ui, ...remaining]).size, all.length);
    assert.ok(integration.every((id) => id.startsWith('OrotIntegrationTests/')));
    assert.ok(ui.every((id) => id.startsWith('OrotUITests/')));
  }
  for (const identifier of [
    'OrotIntegrationTests/ConversationPhotoNormalizerTests/testNoTextGeometryImportsWithBakedOrientationAndNoGPSorExif',
    'OrotIntegrationTests/ConversationPhotoNormalizerTests/testRejectsEmptyMalformedAndOversizedInput',
    'OrotIntegrationTests/NavigationSelectionGlassTests/testCurrentVisibleRailDispatchesWithoutPresenterReceiptAndCoveredOrRemovedRailDoesNot',
    'OrotIntegrationTests/WindowPresentationAnchorIntegrationTests/testDateAnchorWaitsForAttachmentAndReplacesItsOwnRequestWithoutRetargeting',
  ])
    assert.equal(
      iosTestInventory('core', 'integration').filter((value) => value === identifier).length,
      1,
    );
  assert.equal(iosTestInventory('speech', 'preparation').length, 1);
  const authentication = iosTestInventory('core', 'authentication');
  assert.deepEqual(authentication, [
    'OrotIntegrationTests/KeychainAuthenticationIntegrationTests/testKeychainQueryUsesFreshContextAndBlocksProtectedLookupWithoutUi',
    'OrotIntegrationTests/KeychainAuthenticationIntegrationTests/testProtectedKeychainReadUsesPromptedContextAfterBiometricMatch',
  ]);
  assert.ok(authentication.every((identifier) => !iosTestInventory('core').includes(identifier)));
  for (const identifier of [
    'OrotIntegrationTests/RotationGeometryGuardTests/testDuplicateRequestsAndForeignPhasesAreRejected',
    'OrotIntegrationTests/ProgressIndicatorIntegrationTests/testAnimationFollowsWindowAndRequestLifetime',
    'OrotIntegrationTests/NavigationLayoutIntegrationTests/testRootTabAccessibilityKeepsDisabledAndSelectedTraitsTogether',
    'OrotIntegrationTests/NavigationLayoutIntegrationTests/testBackAndHomeNeverExposeRootTabSelectionToAccessibility',
    'OrotIntegrationTests/NavigationLayoutIntegrationTests/testPrimaryNavigationActionsKeepTheirMinimumNativeTargetSize',
    'OrotIntegrationTests/NavigationLayoutIntegrationTests/testContextualPrimaryActionPreservesButtonIdentityAcrossSaveStateUpdates',
  ])
    assert.ok(iosTestInventory('core', 'integration').includes(identifier), identifier);
  assert.ok(
    iosTestInventory('core', 'integration').includes(
      'OrotIntegrationTests/WindowPresentationAnchorIntegrationTests/testBridgeFallbackUsesTheSingleForegroundKeyWindow',
    ),
  );
  assert.ok(
    iosTestInventory('core', 'ui').includes(
      'OrotUITests/RootNavigationUITests/testRootTabRemainsAboveKeyboardAndDismissesIt',
    ),
  );
  assert.throws(() => iosTestInventory('core', 'preparation'));
  assert.throws(() => iosTestInventory('core', 'journey'));
  assert.throws(() => iosTestInventory('speech', 'authentication'));
  assert.throws(() => iosTestInventory('speech', 'unknown'));
  assert.throws(() => iosTestInventory('provider-data', 'ui'));
});
