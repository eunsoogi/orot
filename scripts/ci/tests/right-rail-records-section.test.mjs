import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const directory = 'apps/mobile/ios/OrotUITests/';
const geometry = readFileSync(`${directory}NavigationGeometryUITestConditions.swift`, 'utf8');
const extension = `${directory}NavigationRootBoundaryUITestConditions.swift`;
const source = existsSync(extension) ? readFileSync(extension, 'utf8') : geometry;
const journey = readFileSync(`${directory}RootNavigationUITests.swift`, 'utf8');

// Compare the native oracle to independently maintained product destinations.
// This source contract does not replace native rail geometry or hit delivery.
test('right rail measures precisely the four actual root destinations', () => {
  const product = readFileSync('apps/mobile/src/navigation/rootTabs.ts', 'utf8');
  const expected = [...product.matchAll(/id: '([^']+)'/g)].map((match) => match[1]);
  const roots = source.slice(source.indexOf('let roots ='), source.indexOf('var homeFrame:'));
  const actual = [...roots.matchAll(/\("([a-z]+)", \[/g)].map((match) => match[1]);
  assert.deepEqual(expected, ['overview', 'diet', 'records', 'settings']);
  assert.deepEqual(actual, expected);
  assert.ok(source.includes('right-rail-native-geometry'));
  for (const assertion of [
    'XCTAssertTrue(selected.isSelected)',
    'XCTAssertEqual(indicator.width, indicator.height, accuracy: 0.5)',
    'XCTAssertEqual(indicator.midX, selected.frame.midX, accuracy: 0.5)',
    'XCTAssertEqual(indicator.midY, selected.frame.midY, accuracy: 0.5)',
    'panelSnapshot(app, frames: ["selection": indicator, "selectedControl": selected.frame]',
  ])
    assert.ok(source.includes(assertion), assertion);
});

test('Schedule measures the contextual boundary, then returns to the retained Records root', () => {
  const start = source.indexOf('static func verifyScheduleSectionBoundary');
  assert.ok(start >= 0);
  const section = source.slice(start);
  const ordered = [
    'openTab(app, "records", markers: ["records-title"])',
    '"records-open-schedule"',
    'schedule.tap()',
    'route(app, markers: ["calendar-title", "schedule-retry"])',
    'XCTAssertFalse(UITestConditions.element(app, "records-section-tabs").exists)',
    'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-records").exists)',
    'XCTAssertTrue(UITestConditions.element(app, "schedule-open-appointments").exists)',
    'XCTAssertTrue(UITestConditions.element(app, "open-medical-appointments").exists)',
    'navigationID: "navigation-back", name: "duo-schedule-section-boundary"',
    'assertSameRailCenter(rootFrame, contextualFrames: [scheduleFrame])',
    'tapNavigation(app, "navigation-back")',
    'route(app, markers: ["records-open-schedule", "records-title"])',
    'XCTAssertEqual(schedule.frame.minY, menuBefore.minY, accuracy: 1)',
    'verifyRootSelection(app, tab: "records", testCase: testCase)',
  ];
  let previous = -1;
  for (const value of ordered) {
    const index = section.indexOf(value, previous + 1);
    assert.ok(index > previous, value);
    previous = index;
  }
  assert.doesNotMatch(section, /navigation-tab-schedule|sleep\(|timeout:/);
  assert.ok(
    source.includes(
      'verifyScheduleSectionBoundary(app, rootFrame: XCTUnwrap(homeFrame), testCase: testCase)',
    ),
  );
  const project = readFileSync('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj', 'utf8');
  assert.equal(
    (project.match(/NavigationRootBoundaryUITestConditions.swift in Sources/g) ?? []).length,
    2,
  );
});

test('Recording contextual rail and Back guards still cover the actual Saved Recordings route', () => {
  const rail = journey.slice(
    journey.indexOf('func testRightRail'),
    journey.indexOf('/// The original rail'),
  );
  const capture = readFileSync(`${directory}RecordingCaptureUITestConditions.swift`, 'utf8');
  const returnStart = capture.indexOf('static func returnToRecords');
  assert.ok(returnStart >= 0);
  assertInOrder(rail, [
    'verifyRootBoundaries(app, testCase: self)',
    'XCTAssertEqual(home.control.label, "한눈에 탭")',
    'XCTAssertEqual(home.toolbar.frame.width, 48, accuracy: 0.5)',
    'openTab(app, "records", markers: ["records-title"])',
    'try RecordingCaptureUITestConditions.open(fromRecords: app)',
    'captureRecordingBoundary(app, testCase: self)',
    'assertSameRailCenter(rootFrame, contextualFrames: contextualFrames)',
    'XCTAssertEqual(back.toolbar.frame.width, 48, accuracy: 0.5)',
    'XCTAssertEqual(back.control.label, "이전 화면으로 돌아가기")',
    'XCTAssertFalse(app.buttons["navigation-home"].exists)',
    'try RecordingCaptureUITestConditions.returnToRecords(fromCapture: app)',
  ]);
  // Keep the independent rail journey bound to the actual two-step capture route and its two Back levels.
  assertInOrder(capture.slice(0, returnStart), [
    'static func open(fromRecords',
    '"records-open-saved-recordings"',
    'library.tap()',
    'route(app, markers: ["recording-library-panel"])',
    'tap(app, id: "saved-recordings-new", label: "녹음 시작")',
    'route(app, markers: ["recording-controls-fullscreen"])',
  ]);
  assertInOrder(capture.slice(returnStart), [
    'tapNavigation(app, "navigation-back")',
    'route(app, markers: ["recording-library-panel"])',
    'tapNavigation(app, "navigation-back")',
    'route(app, markers: ["records-title"])',
  ]);
  assert.doesNotMatch(rail + capture, /records-new-recording/);
});

function assertInOrder(sourceText, expected) {
  let previous = -1;
  for (const value of expected) {
    const index = sourceText.indexOf(value, previous + 1);
    assert.ok(index > previous, value);
    previous = index;
  }
}

test('Recording boundary waits for the actual fullscreen route without weakening geometry', () => {
  const geometry = readFileSync(
    'apps/mobile/ios/OrotUITests/NavigationGeometryUITestConditions.swift',
    'utf8',
  );
  const helper = geometry.slice(
    geometry.indexOf('static func captureRecordingBoundary'),
    geometry.indexOf('/// Measure child viewports'),
  );
  const product = readFileSync('apps/mobile/src/recording/RecordingControls.tsx', 'utf8');
  assert.ok(product.includes('testID="recording-controls-fullscreen"'));
  assert.ok(helper.includes('route(app, markers: ["recording-controls-fullscreen"])'));
  assert.ok(
    helper.includes(
      'return try captureBoundary(app, navigationID: "navigation-back", name: "recording-content-boundary", testCase: testCase)',
    ),
  );
  assert.ok(!helper.includes('recording-controls-scroll'));
  assert.ok(!helper.includes('timeout'));
  const backJourney = journey.slice(
    journey.indexOf('func testBackRemainsReachableWithoutHomeButton'),
    journey.indexOf('capture(app, "records-after-back")'),
  );
  assertInOrder(backJourney, [
    'try RecordingCaptureUITestConditions.open(fromRecords: app)',
    'try NavigationGeometryUITestConditions.verifyRecordingBackPresentation(app, testCase: self)',
    'try RecordingCaptureUITestConditions.returnToRecords(fromCapture: app)',
  ]);

  const presentation = source.slice(
    source.indexOf('static func verifyRecordingBackPresentation'),
    source.indexOf('private static func verifySettingsTopShortcut'),
  );
  assertInOrder(presentation, [
    'XCTAssertFalse(app.buttons["navigation-home"].exists)',
    'if let edge = NavigationUITestConditions.compactBackGestureRegion(app)',
    'XCTAssertTrue(edge.frame.intersects(app.frame), app.debugDescription)',
    'XCTAssertFalse(UITestConditions.element(app, "navigation-back").exists)',
    '} else {',
    'try NavigationGeometryUITestConditions.captureRecordingBoundary(app, testCase: testCase)',
    'XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-back").control.isHittable)',
  ]);
  assertInOrder(source, [
    'static func compactBackGestureRegion',
    '"navigation-compact-back-gesture-region"',
    'return edge.exists ? edge : nil',
  ]);
});
