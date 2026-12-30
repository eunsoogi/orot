import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const ios = 'apps/mobile/ios/OrotUITests/';

test('current Routes checks every real saved kind and keeps the retired Overview entries out of accessibility', () => {
  const source = read(`${ios}AiFeatureNavigationUITests.swift`);
  const body = source.slice(
    source.indexOf('func testAiScreensAndSeparateHistoriesAcrossAppearanceChanges'),
    source.indexOf('/// Numeric records'),
  );
  assert.match(body, /OROT_ROUTES_GENERATED_RECORDS", "synthetic"/);
  assert.match(body, /OROT_IOS_FIXTURE_SESSION/);
  assert.match(body, /GeneratedRecordsRoutesUITestConditions.inspect/);
  assert.doesNotMatch(
    body,
    /rag-conversation-sessions-toggle|conversation-history-screen|saved-visit-questions-screen/,
  );
  const helper = read(`${ios}GeneratedRecordsRoutesUITestConditions.swift`);
  const fixture = read('apps/mobile/e2e/routesGeneratedRecordsFixture.ts');
  const reports = [
    ['summary', 'synthetic-routes-possibilities', '합성 기록에서 살펴볼 가능성이에요.'],
    ['summary', 'synthetic-routes-health-summary', '합성 건강 정보 요약이에요.'],
    ['summary', 'synthetic-routes-daily-report', '합성 오늘의 보고서예요.'],
    ['visit', 'synthetic-routes-appointment', '합성 건강 기록을 진료에서 확인할까요?'],
  ];
  for (const [kind, id, prose] of reports) {
    assert.ok(helper.includes(`("${kind}:${id}", "${prose}")`), id);
    assert.ok(fixture.includes(id) && fixture.includes(prose), id);
  }
  const ordered = (steps) => {
    let after = 0;
    for (const step of steps) {
      const index = helper.indexOf(step, after);
      assert.ok(index >= after, `Missing or out-of-order route assertion: ${step}`);
      after = index + step.length;
    }
  };
  // The direct Records child has an internal list Back and a separate native route Back.
  ordered([
    'openTab(app, "records", markers: NavigationUITestConditions.recordsMarkers)',
    'XCTAssertFalse(browser.exists)',
    'app.buttons["records-open-generated-reports"]',
    'try tap(open, in: app)',
    'route(app, markers: ["generated-report-browser"])',
    'for (key, text) in reports {',
    'try tap(row, in: app)',
    '"generated-report-detail"',
    'prose(prose, expected: text, in: app)',
    'assertReadOnly(app)',
    // The detail is a separate native route; the route Back returns to the original list row.
    'XCTAssertFalse(app.buttons["generated-report-back"].exists',
    'tapNavigation(app, "navigation-back")',
    'route(app, markers: ["generated-report-browser"])',
    'XCTAssertFalse(UITestConditions.element(app, "generated-report-detail").exists)',
    'XCTAssertTrue(UITestConditions.exists(row))',
    'tapNavigation(app, "navigation-back")',
    'route(app, markers: NavigationUITestConditions.recordsMarkers)',
    'XCTAssertFalse(browser.exists)',
    '"navigation-tab-records"',
    'XCTAssertTrue(records.isSelected)',
    'openTab(app, "overview", markers: ["overview-title", "overview-next-appointment-clinic"])',
    'try revealOverviewTitle(app)',
    'XCTAssertFalse(UITestConditions.element(app, "overview-quick-actions").exists',
    'XCTAssertFalse(UITestConditions.element(app, "overview-prepare-visit").exists',
    'XCTAssertFalse(app.buttons[label].exists',
    // Overview is the single Conversation home; the retired conversation tab must stay absent.
    'route(app, markers: ["rag-conversation-screen"])',
    'NavigationUITestConditions.assertRetiredConversationTabAbsent(app)',
  ]);
  const navigation = read(`${ios}NavigationUITestConditions.swift`);
  assert.match(
    navigation,
    /static func assertRetiredConversationTabAbsent\(_ app: XCUIApplication\) \{\s*XCTAssertFalse\(UITestConditions\.element\(app, "navigation-tab-conversation"\)\.exists, app\.debugDescription\)/,
  );
  assert.doesNotMatch(helper, /tap\(back, in: app|"목록으로"/);
  assert.doesNotMatch(helper, /openTab\(app, "conversation"/);
  assert.doesNotMatch(source, /scene\.frame\.minY > app\.frame\.minY/);
  assert.doesNotMatch(body, /openTab\(app, "conversation"/);
  assert.match(body, /openTab\(app, "overview", markers: \["rag-conversation-screen"\]\)/);
  // The native AX tree exposes detail and content as siblings; ownership is frame containment.
  assert.doesNotMatch(
    helper,
    /descendants\(matching: \.any\)\.matching\(identifier: "generated-report-detail"\)/,
  );
  for (const check of [
    'detailFrame.contains(measuredContent)',
    'detailFrame.contains(titleFrame)',
    'XCTAssertFalse(contentFrame.contains(titleFrame)',
    'XCTAssertTrue(contentFrame.contains(frame)',
    '"generated-report-paragraph-")).allElementsBoundByIndex',
  ])
    assert.ok(helper.includes(check), check);
  assert.match(fixture, /questionId: 'synthetic-routes-question'/);
  assert.match(fixture, /appointmentId: 'synthetic-routes-appointment'/);
  assert.match(fixture, /id: ids\.questionId,[\s\S]*appointmentId: appointment\.id,/);
  assert.match(helper, /for id in .*"inference-disclosure-sheet".*\{\s*XCTAssertFalse/);
  assert.match(
    helper,
    /XCTAssertFalse\(UITestConditions.element\(app, "rag-conversation-sessions-toggle"\).exists\)/,
  );
  assert.match(body, /for dark in \[false, true\]/);
  assert.match(body, /UICTContentSizeCategoryAccessibilityXXXL/);
  assert.doesNotMatch(body, /navigation-tab-schedule|openTab\(app, "schedule"/);
  assert.match(source, /records-open-schedule/);
  assert.match(source, /schedule\.isEnabled && schedule\.isHittable/);
  assert.match(body, /node\(app, "open-medical-appointments"\)/);
  assert.match(
    body,
    /XCTAssertTrue\(UITestConditions\.exists\(node\(app, "medical-appointment-confirmation"\)\)\)/,
  );
  assert.match(
    body,
    /XCTAssertFalse\(node\(app, "medical-appointment-select-provider"\)\.exists\)/,
  );
  assert.match(
    body,
    /tapNavigation\(app, "navigation-tab-settings"\)[\s\S]*node\(app, "settings-open-provider"\)[\s\S]*modelSettings\.tap\(\)[\s\S]*XCTAssertTrue\(UITestConditions\.exists\(node\(app, "settings-provider-screen"\)\)\)/,
  );
});

test('fixture stays opt-in and mounted only after awaited production writes', () => {
  for (const file of ['capabilityTestEntry.ts', 'e2eRouterEntry.tsx'])
    assert.ok(read(`apps/mobile/e2e/${file}`).includes('routesGeneratedRecordsEnabled('));
  const entry = read('apps/mobile/e2e/routesGeneratedRecordsProbeEntry.tsx');
  assert.match(entry, /state === 'ready' \? \(\s*<App \/>/);
  assert.match(entry, /nativeTestControl: Boolean\(NativeModules.OrotTestControl\)/);
  assert.match(entry, /seed: seedRoutesGeneratedRecords/);
  const project = read('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj');
  assert.equal((project.match(/GeneratedRecordsRoutesUITestConditions.swift/g) ?? []).length, 6);
});

// The ordinary entry must not eagerly evaluate storage before native polyfills.
test('router admission remains pure and preserves the existing polyfill-first boundary', () => {
  const selection = read('apps/mobile/e2e/routesGeneratedRecordsSelection.ts');
  assert.doesNotMatch(selection, /import |require\(/);
  const router = read('apps/mobile/e2e/e2eRouterEntry.tsx');
  assert.ok(router.startsWith("import 'react-native-get-random-values';"));
  for (const file of ['capabilityTestEntry.ts', 'e2eRouterEntry.tsx']) {
    const source = read(`apps/mobile/e2e/${file}`);
    assert.ok(source.includes("from './routesGeneratedRecordsSelection'"));
    assert.ok(!source.includes("from './routesGeneratedRecordsPreparation'"));
  }
});
