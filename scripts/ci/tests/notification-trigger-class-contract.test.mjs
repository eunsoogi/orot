import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { iosAcceptanceDiagnosticTests } from '../ios-acceptance-diagnostic-inventory.mjs';
import { environmentForRunner } from '../ios-test-reminder-diagnostic.mjs';

test('trigger comparison is opt-in, records each outcome and cleans each owned request', () => {
  const source = readFileSync(
    'apps/mobile/ios/OrotIntegrationTests/DailyReminderSystemCenterTests.swift',
    'utf8',
  );
  const section = source.slice(
    source.indexOf('func testNotificationTriggerClassRegistrationComparison'),
  );
  const selector =
    'OrotIntegrationTests/DailyReminderSystemCenterTests/testNotificationTriggerClassRegistrationComparison';
  assert.ok(iosAcceptanceDiagnosticTests.includes(selector));
  for (const token of [
    'OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON',
    'settings.authorizationStatus == .authorized',
    'UNCalendarNotificationTrigger(dateMatching: components, repeats: false)',
    'UNTimeIntervalNotificationTrigger(timeInterval: 300, repeats: false)',
    '("immediate", nil)',
    'center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))',
    'center.pendingNotificationRequests()',
    'center.removePendingNotificationRequests(withIdentifiers: [identifier])',
    'center.removeDeliveredNotifications(withIdentifiers: [identifier])',
    'authorization=\\(settings.authorizationStatus.rawValue)',
    'let native = error as NSError',
    'native.domain == UNErrorDomain ? "rejected-un,code=UNErrorDomain/\\(native.code)"',
    'rejected-other',
    'notification-trigger-class-comparison',
  ])
    assert.ok(section.includes(token), token);
  assert.ok(section.indexOf('removeDeliveredNotifications') < section.indexOf('XCTAttachment'));
  assert.doesNotMatch(section, /localizedDescription|userInfo|String\(describing: error\)/u);
  assert.doesNotMatch(section, /DailyReminderNotifications\(defaults:|XCTAssertTrue\(.*pending/u);
});

test('the runner admits the opt-in only for the single Core comparison', () => {
  const selector =
    'OrotIntegrationTests/DailyReminderSystemCenterTests/testNotificationTriggerClassRegistrationComparison';
  const flag = { TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'YES' };
  assert.equal(
    environmentForRunner('core', [selector], 'invocation', flag)
      .TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON,
    'YES',
  );
  for (const [profile, selected, input] of [
    ['duo', [selector], flag],
    ['core', [selector, 'other'], flag],
    ['core', ['other'], flag],
    ['core', [selector], { TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'NO' }],
    ['core', [selector], { OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'YES' }],
  ])
    assert.throws(
      () => environmentForRunner(profile, selected, 'invocation', input),
      /exact single Core selector/,
    );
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
    /exact single Core selector/,
  );
  assert.throws(
    () =>
      environmentForRunner('core', [selector], 'invocation', {
        ...flag,
        TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON: 'YES',
      }),
    /exact single Core selector/,
  );
  const entry = readFileSync('apps/mobile/e2e/notificationPermissionPreparationEntry.tsx', 'utf8');
  assert.match(entry, /AppointmentReminderModule\.requestAuthorization\(\)/u);
  assert.match(entry, /OROT_NOTIFICATION_PERMISSION_PREP === 'synthetic'/u);
  assert.doesNotMatch(entry, /\.replace\(|\.writeSelection\(|\.add\(/u);
  const native = readFileSync(
    'apps/mobile/ios/OrotMobile/AppointmentReminderNotifications.swift',
    'utf8',
  );
  const request = native.slice(
    native.indexOf('func requestAuthorization() async throws -> String'),
    native.indexOf('func replace(_ plan:'),
  );
  assert.match(request, /center\.requestAuthorization\(options: \[\.alert\]\)/u);
  assert.doesNotMatch(request, /center\.add\(|\.replace\(|UserDefaults/u);
  const ui = readFileSync(
    'apps/mobile/ios/OrotUITests/DailyReminderHistoryRetryObservation.swift',
    'utf8',
  );
  assert.match(
    ui,
    /testPrepareNotificationPermissionWithoutScheduling[\s\S]*\["notDetermined", "authorized", "denied", "unavailable", "error"\]\.contains\(UITestConditions\.text\(status\)\)[\s\S]*XCTAssertEqual\(UITestConditions\.text\(status\), "notDetermined"\)/u,
  );
  assert.match(
    ui,
    /testPrepareNotificationPermissionWithoutScheduling[\s\S]*notDetermined[\s\S]*springboard\.alerts[\s\S]*allow\.tap\(\)[\s\S]*authorized/u,
  );
});
