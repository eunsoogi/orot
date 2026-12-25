import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateReminderDiagnosticTrace } from '../ios-test-reminder-trace.mjs';
import { iosAcceptanceDiagnosticTests } from '../ios-acceptance-diagnostic-inventory.mjs';

const source = readFileSync(
  new URL(
    '../../../apps/mobile/ios/OrotUITests/DailyReminderDeliveryUITests.swift',
    import.meta.url,
  ),
  'utf8',
);
// This checks maintained native-oracle wiring, not execution of system delivery or UI behavior.
test('the opt-in real-banner journey requires the selected Overview root', () => {
  assert.ok(
    iosAcceptanceDiagnosticTests.includes(
      'OrotUITests/DailyReminderDeliveryUITests/testScheduledDailyReminderOpensPreparationFromSystemBanner',
    ),
  );
  assert.match(source, /navigationAction\(app, "navigation-tab-overview"\)/u);
  assert.match(source, /XCTAssertTrue\(overview\.control\.isSelected/u);
  assert.match(source, /XCTAssertTrue\(overview\.control\.isHittable/u);
  assert.match(source, /XCTAssertFalse\(app\.buttons\["navigation-back"\]\.exists/u);
  assert.match(source, /XCTAssertEqual\(screens\.count, 1/u);
  assert.equal((source.match(/try assertOverviewRoot\(app\)/gu) ?? []).length, 3);
  assert.match(
    source,
    /XCTAssertEqual\(UITestConditions\.text\(reportDate\), displayedIdentity\)/u,
  );
});

test('History fixtures keep native Retry and owned sender observations distinct from the Visit Questions read', () => {
  const observation = readFileSync(
    new URL(
      '../../../apps/mobile/ios/OrotUITests/DailyReminderHistoryRetryObservation.swift',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(
    source,
    /tapBanner\(notification, app: app\)[\s\S]*assertDispatch\(app, fixture: fixture,/u,
  );
  assert.match(observation, /let tappedAt = Int64\(Date\(\)[^\n]*\n\s*notification\.tap\(\)/u);
  assert.match(
    observation,
    /try assertRetryTouch\(app, testCase: testCase\)[\s\S]*XCTAssertEqual\(held.sends, 0[\s\S]*release\.tap\(\)/u,
  );
  assert.match(
    observation,
    /XCTAssertFalse\(retry\.exists[\s\S]*conversation-composer-history[\s\S]*history\.tap\(\)[\s\S]*conversation-read-only-transcript[\s\S]*XCTAssertTrue\(UITestConditions\.exists\(retry\)/u,
  );
  assert.match(observation, /XCTAssertEqual\(observed\.sends, 1/u);
  assert.match(observation, /XCTAssertEqual\(observed\.matchingSends, 1/u);
  assert.match(
    observation,
    /read\.start\.at >= tappedAt[\s\S]*\.postTapPending : \.postTapSettled/u,
  );
  assert.match(observation, /settled\.at < tappedAt \? \.previouslySettled : \.carriedSettlement/u);
  assert.match(observation, /return visitPhase\(value, tappedAt: tappedAt\) == \.postTapSettled/u);
  assert.match(observation, /XCTAssertLessThan\(released\.order, restored\.order/u);
  assert.match(observation, /XCTAssertLessThan\(restored\.order, send\.order/u);
});

test('the original real OS and explicit warm/cold boundaries remain in the journey', () => {
  for (const token of [
    'OROT_DAILY_REMINDER_DELIVERY_TEST',
    'OROT_DAILY_REMINDER_DELIVERY_MODE',
    'mode == "cold"',
    'app.terminate()',
    'XCUIDevice.shared.press(.home)',
    'ReminderJourneyObservation.deliveredBanner(',
    'tapBanner(notification, app: app)',
    'notification.label == "오늘의 기록을 확인해 보세요."',
    'scheduleReminder(app, in: scroll)',
  ])
    assert.ok(source.includes(token), token);
  assert.doesNotMatch(source, /enqueueSyntheticReply|simctl push/u);
});

test('fresh reminder setup uses the visible switch and reads the status only after Save', () => {
  const schedule = source.slice(source.indexOf('private func scheduleReminder'));
  assert.match(source, /element\(app, "settings-notifications-scroll"\)\.scrollViews\.firstMatch/u);
  assert.match(schedule, /scroll\.switches\["settings-daily-reminder-switch"\]/u);
  assert.match(schedule, /UITestConditions\.scrollTo\(toggle, in: scroll\)/u);
  const save = schedule.indexOf('save.tap()');
  assert.ok(save >= 0);
  assert.doesNotMatch(schedule.slice(0, save), /settings-daily-reminder-status/u);
  assert.match(
    schedule.slice(save),
    /settings-daily-reminder-status[\s\S]*contains\(successText\)/u,
  );
  const wait = schedule.indexOf('wait(for: [scheduled], on: [status])');
  const receipt = schedule.indexOf(
    'runActivity(named: DailyReminderHistoryRetryObservation.scheduleOutcome(',
  );
  const requireScheduled = schedule.indexOf(
    'XCTAssertTrue(UITestConditions.text(status).contains(successText)',
  );
  assert.ok(wait > save && receipt > wait && requireScheduled > receipt);
});

// Home is not itself proof of backgrounding; activation must follow observed state.
test('the return observation waits for background and foreground without sleeps', () => {
  assert.match(
    source,
    /wait\(for: \[suspended\], on: \[app\]\).*completed[\s\S]*app\.activate\(\)[\s\S]*wait\(for: \[returned\], on: \[app\]\).*completed/u,
  );
  assert.doesNotMatch(source, /Thread\.sleep|sleep\(/u);
});

// Fresh core installs must traverse the real appearance form before Settings.
test('daily reminder preparation completes visible onboarding without persistence bypass', () => {
  const helper = readFileSync(
    new URL(
      '../../../apps/mobile/ios/OrotUITests/ReminderJourneyObservation.swift',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(
    source,
    /defer.*terminateStandaloneApp[\s\S]*try ReminderJourneyObservation\.prepareAppearance\(app\)[\s\S]*let settingsTab/u,
  );
  for (const token of [
    'assistant-appearance-scroll',
    'identifier: "별"',
    'star.isHittable',
    'guard !settings.exists, !back.exists, onboarding.exists else { return }',
    'star.tap()',
    'FormUITestConditions.reveal(save',
    'save.isEnabled, save.isHittable',
    'save.tap()',
    'XCTAssertFalse(onboarding.exists)',
  ])
    assert.ok(helper.includes(token), token);
  assert.doesNotMatch(source, /OROT_TEST_ASSISTANT_APPEARANCE|reset\(|preseed\(/u);
});

// Source contract only: Swift assertions below still require their native/host execution.
test('wheel options pad minutes without changing hour or calendar semantics', () => {
  assert.match(source, /minute \? String\(format: "%02d", number\) : String\(number\)/u);
  assert.match(source, /isHour\(value\) != minute/u);
  assert.match(source, /periodValue\.contains\("오전"\) != periodValue\.contains\("오후"\)/u);
  assert.ok(source.includes('Date().addingTimeInterval(180)'));
  assert.ok(source.includes('Calendar.current.dateComponents([.hour, .minute], from: target)'));
});

test('daily diagnostics observe one real add and preserve explicit rollback branches', () => {
  const native = readFileSync(
    new URL(
      '../../../apps/mobile/ios/OrotMobile/DailyReminderNotifications.swift',
      import.meta.url,
    ),
    'utf8',
  );
  const module = readFileSync(
    new URL('../../../apps/mobile/ios/OrotMobile/DailyReminderModule.swift', import.meta.url),
    'utf8',
  );
  assert.match(
    native,
    /#if OROT_TESTS\s+try await DailyReminderDiagnostic\.aroundAdd \{ try await center\.add\(request\) \}\s+#else\s+try await center\.add\(request\)\s+#endif/u,
  );
  assert.match(
    native,
    /recordDailyReminderDiagnostic\(\.dailyRollback, error: error\)[\s\S]*cancel\(\)[\s\S]*return \["status": "error"/u,
  );
  for (const branch of ['dailyInvalidPreference', 'dailyDisabled', 'dailyAuthorizationRejected'])
    assert.ok(native.includes(`recordDailyReminderDiagnostic(.${branch})`));
  assert.match(
    module,
    /OROT_TEST_DAILY_REMINDER_DIAGNOSTICS[\s\S]*AppointmentReminderDiagnosticTrace.enabledRunID != nil/u,
  );
  assert.doesNotMatch(module, /localizedDescription|JSONEncoder|userInfo\[/u);
});

test('daily rollback export accepts only existing closed error domains and rejects payload fields', () => {
  const runID = '9ae30a38-2911-4555-b5a3-948a6ec879d9';
  const event = {
    runID,
    processID: 1,
    callSequence: 1,
    monotonicNanoseconds: '1',
    stage: 'daily-rollback-reject',
    errorDomain: 'other',
    errorCode: 47,
    ownErrorCase: 'other',
  };
  const line = (value) =>
    JSON.stringify(
      Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))),
    ) + '\n';
  assert.equal(validateReminderDiagnosticTrace(line(event), runID).events, 1);
  for (const extra of [
    { errorDomain: 'private-domain' },
    { userInfo: {} },
    { localizedDescription: 'private' },
    { selectedTime: '23:28' },
    { endpoint: 'private' },
  ]) {
    assert.throws(() => validateReminderDiagnosticTrace(line({ ...event, ...extra }), runID));
  }
});
