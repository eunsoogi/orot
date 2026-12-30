import assert from 'node:assert/strict';
import test from 'node:test';
import {
  duoAcceptanceDiagnosticTests,
  iosAcceptanceDiagnosticTests,
} from '../ios-acceptance-diagnostic-inventory.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { resolveIosTestProfileSelection } from '../ios-test-profile-selection.mjs';
import { environmentForRunner } from '../ios-test-reminder-diagnostic.mjs';
import { notificationPermissionProbeLogPredicate } from '../ios-test-trigger-class-diagnostic.mjs';

test('only the exact permission probe captures the two content-free native boundaries', () => {
  const selector =
    'OrotUITests/DailyReminderDeliveryUITests/testPrepareNotificationPermissionWithoutScheduling';
  const flag = { TEST_RUNNER_OROT_NOTIFICATION_PERMISSION_PREPARATION: 'YES' };
  const predicate = notificationPermissionProbeLogPredicate('core', [selector], flag);
  assert.match(predicate, /category == "notification-permission-preparation"/u);
  assert.deepEqual(
    [...predicate.matchAll(/eventMessage == "([^"]+)"/gu)].map((match) => match[1]),
    ['native-status-entered', 'system-settings-returned'],
  );
  assert.equal(notificationPermissionProbeLogPredicate('duo', [selector], flag), predicate);
  assert.equal(notificationPermissionProbeLogPredicate('speech', [selector], flag), null);
  assert.equal(notificationPermissionProbeLogPredicate('core', [selector], {}), null);
  assert.equal(notificationPermissionProbeLogPredicate('core', [selector, 'other'], flag), null);
});

test('the runner rejects an invalid comparison opt-in or selection', () => {
  const selector =
    'OrotIntegrationTests/DailyReminderSystemCenterTests/testNotificationTriggerClassRegistrationComparison';
  const flag = { TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'YES' };
  assert.equal(
    environmentForRunner('core', [selector], 'invocation', flag)
      .TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON,
    'YES',
  );
  for (const [profile, selected, input] of [
    ['fixtures', [selector], flag],
    ['core', [selector, 'other'], flag],
    ['core', ['other'], flag],
    ['core', [selector], { TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'NO' }],
    ['core', [selector], { OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'YES' }],
  ])
    assert.throws(
      () => environmentForRunner(profile, selected, 'invocation', input),
      /exact single Core or Duo selector/,
    );
});

test('Duo notification qualification admits each existing diagnostic only with its exact opt-in', () => {
  for (const [selector, flag] of [
    [
      'OrotUITests/DailyReminderDeliveryUITests/testPrepareNotificationPermissionWithoutScheduling',
      'TEST_RUNNER_OROT_NOTIFICATION_PERMISSION_PREPARATION',
    ],
    [
      'OrotIntegrationTests/DailyReminderSystemCenterTests/testNotificationTriggerClassRegistrationComparison',
      'TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON',
    ],
  ]) {
    assert.ok(duoAcceptanceDiagnosticTests.includes(selector));
    assert.ok(iosAcceptanceDiagnosticTests.includes(selector));
    assert.ok(!iosTestInventory('duo').includes(selector));
    for (const profile of ['core', 'duo']) {
      const admission = resolveIosTestProfileSelection(profile, [selector]);
      assert.equal(admission.hostPreparation, false);
      assert.equal(admission.isFixtureProfile, false);
      assert.equal(
        environmentForRunner(profile, [selector], 'invocation', { [flag]: 'YES' })[flag],
        'YES',
      );
    }
    assert.throws(
      () => environmentForRunner('duo', [selector], 'invocation', {}),
      /exact single Core or Duo selector/,
    );
    assert.throws(
      () => resolveIosTestProfileSelection('duo', [selector, 'other']),
      /explicit single journey/,
    );
  }
});

test('permission preparation is isolated and never schedules an OS request', () => {
  const selector =
    'OrotUITests/DailyReminderDeliveryUITests/testPrepareNotificationPermissionWithoutScheduling';
  const flag = { TEST_RUNNER_OROT_NOTIFICATION_PERMISSION_PREPARATION: 'YES' };
  assert.ok(iosAcceptanceDiagnosticTests.includes(selector));
  assert.equal(
    environmentForRunner('core', [selector], 'invocation', flag)
      .TEST_RUNNER_OROT_NOTIFICATION_PERMISSION_PREPARATION,
    'YES',
  );
  assert.throws(
    () => environmentForRunner('core', [selector, 'other'], 'invocation', flag),
    /exact single Core or Duo selector/,
  );
  assert.throws(
    () =>
      environmentForRunner('core', [selector], 'invocation', {
        ...flag,
        TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'YES',
      }),
    /exact single Core or Duo selector/,
  );
});
