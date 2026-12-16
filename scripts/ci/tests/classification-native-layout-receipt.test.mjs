import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
const swift = readFileSync('apps/mobile/ios/OrotUITests/ClassificationStagesUITests.swift', 'utf8');
const compactList = readFileSync(
  'apps/mobile/ios/OrotUITests/ClassificationResultScrollingUITestConditions.swift',
  'utf8',
);
const owner = readFileSync('apps/mobile/ios/OrotUITests/FormWindowOwnership.swift', 'utf8');
const entry = readFileSync('apps/mobile/e2e/ClassificationProbeScreen.tsx', 'utf8');
test('existing staged journey samples actual geometry without replacing its oracles', () => {
  assert.match(entry, /onPress=\{layout\.request\}/);
  for (const stage of ['confirmation', 'progress-\\(percent)'])
    assert.ok(swift.includes(`captureStageLayout(app, stage: "${stage}", anchor: anchor`));
  for (const oracle of [
    'percent: 0, calls: 1',
    'percent: 88, calls: 2',
    'percent: 100, calls: 2',
    'Every segment of the long synthetic title',
    'for index in 2 ... 9',
    'XCTAssertGreaterThanOrEqual(action.frame.height, 44)',
    'XCTAssertTrue(action.isHittable)',
  ])
    assert.ok(swift.includes(oracle));
  assert.match(owner, /contentSizeCategory/);
  const scene = swift.indexOf(
    'try settleReaderScene(app, session: sceneSession, hostID: "medical-appointment-fullscreen")',
  );
  assert.ok(
    scene > 0 && scene < swift.indexOf('ClassificationConsentUITestSupport.openSettingsChoice'),
  );
  assert.match(swift, /environment\["OROT_CLASSIFICATION_WIDE_STAGE_VALIDATION"\] == "YES"/);
  assert.match(owner, /XCTAssertGreaterThan\(frame.width, frame.height/);
  assert.match(owner, /UIContentSizeCategory\.accessibilityExtraExtraExtraLarge\.rawValue/);
  assert.match(entry, /staged && defaultWideStage && !scenePreparationEnded/);
  assert.match(entry, /<ClassificationReaderSceneControl \/>/);
  assert.match(entry, /if \(staged && defaultWideStage\) setScenePreparationEnded\(true\)/);
  assert.match(owner, /safeAreaInsets/);
  assert.doesNotMatch(
    swift + owner,
    /UICTContentSizeCategory|preferredContentSizeCategory|simctl|sleep\(/,
  );
  const baseline = swift.indexOf(
    'captureStageLayout(app, stage: "confirmation-before-settings", settled: settled)',
  );
  assert.ok(
    scene < baseline &&
      baseline < swift.indexOf('ClassificationConsentUITestSupport.openSettingsChoice'),
  );
  assert.match(owner, /let scopedIDs = required \+ \[markerID, counterID\]/);
  const firstOwner = owner.indexOf('required: scopedIDs)');
  const tap = owner.indexOf('counter.tap()');
  const responseOwner = owner.indexOf('required: scopedIDs)', firstOwner + 1);
  const read = owner.indexOf('UITestConditions.text(scoped(owner, markerID))');
  assert.ok(firstOwner > 0 && firstOwner < tap && tap < responseOwner && responseOwner < read);
  assert.match(owner, /stableStageFrame\(owner.frame, frame\)/);
  assert.match(owner, /let resultListID = "classification-result-list"/);
  assert.match(owner, /let listResults = phase == 2 && node\(app, resultListID\)\.exists/);
  assert.match(
    owner,
    /let resultIDs = listResults \? \[resultListID\] : \[viewportID, "classification-page-text"\]/,
  );
  assert.ok(owner.includes('(paging ? ["classification-stage-footer"] : []) + actions'));
  assert.match(owner, /phase == 2 \? resultIDs : \[\]/);
  assert.match(compactList, /captureStageLayout\(app, stage: "result-list-start"/);
  assert.match(compactList, /captureStageLayout\(app, stage: "result-list-end"/);
  assert.match(compactList, /list\.frame\.insetBy\(dx: -1, dy: -1\)\.contains/);
  assert.match(compactList, /fullyVisible\(row\)/);
  assert.match(compactList, /withVelocity: \.slow/);
  assert.match(compactList, /readSingleResultDetail\(app\)/);
  assert.match(compactList, /XCTAssertFalse\(node\(app, id\).exists/);
  assert.match(compactList, /tap\(app, "classification-detail-back"\)/);
  const dockCheck = swift.indexOf('try assertClassificationCircleDock');
  assert.ok(dockCheck > 0 && dockCheck < swift.indexOf('try readScrollableResults'));
  assert.ok(swift.includes('environment["OROT_CLASSIFICATION_MOTION_ONLY"] == "YES"'));
  const motionScope = swift.indexOf('if motionOnly {');
  const scroll = swift.indexOf('try readScrollableResults');
  assert.ok(dockCheck < motionScope && motionScope < scroll);
  assert.match(swift.slice(motionScope, scroll), /assertClassificationCircleReturn[\s\S]*return/);
  assert.match(swift.slice(scroll), /readScrollableResults[\s\S]*assertClassificationCircleReturn/);

  assert.match(compactList, /guard expectLeft \? sideOrder : stackedOrder else/);
  assert.match(compactList, /guard node\(app, id\)\.waitForExistence\(timeout: 4\) else/);
  assert.match(compactList, /guard returnedLast\.waitForExistence\(timeout: 4\) else/);
  const preTap = compactList.indexOf('guard let beforeSample, last.isHittable else');
  assert.ok(preTap > 0 && preTap < compactList.indexOf('last.tap()'));
  assert.ok(compactList.includes('row.maxY - viewport.maxY + 12'));
  assert.ok(compactList.includes('sample.viewport.contains(sample.row)'));
  assert.ok(compactList.includes('stableStageFrame(sample.row, previous.row)'));
  assert.match(
    compactList,
    /waitForSettledClassificationRow\(in: returnedList, row: returnedLast\)/,
  );
  assert.match(compactList, /stableStageFrame\(listAfter, listBefore\)/);
  assert.match(compactList, /stableStageFrame\(after, before\)/);
  assert.match(
    compactList,
    /listAfter\.insetBy\(dx: -1, dy: -1\)\.contains\(after\) && returnedLast\.isHittable/,
  );
  assert.match(
    compactList,
    /XCTAssertFalse\(listAfter\.insetBy\(dx: -1, dy: -1\)\.contains\(firstAfter\)/,
  );
  assert.match(compactList, /XCTAssertEqual\(labels\.count, 9\)/);
  assert.match(swift, /XCTAssertFalse\(node\(app, "medical-appointment-next-result"\).exists\)/);
  assert.match(swift, /tap\(app, "classification-detail-back"\)/);
  assert.match(owner, /guard phase == 0 else \{ return false \}/);
  assert.match(owner, /acceptsOptionalStageMarker\(global: total, owned: owned\)/);
  assert.match(owner, /receipt\["confirmationTextViewportProjected"\] = sawConfirmationViewport/);
  assert.match(
    owner,
    /var actions = phase == 1 \? \["classification-release-response"\] : \["medical-appointment-import"\]/,
  );
  assert.match(owner, /if paging \{\s*actions \+= pagerIDs/);
  assert.match(entry, /testID="classification-probe-open-settings"/);
  assert.doesNotMatch(owner + entry, /medical-appointment-select-provider/);
  assert.match(owner, /XCTAssertEqual\(current.windowID, anchor.windowID\)/);
  assert.match(owner, /XCTAssertEqual\(current.sceneID, anchor.sceneID\)/);
  assert.match(owner, /FormScrollGeometry.stableStageFrame\(target.frame, observed\)/);
  assert.match(owner, /total.allSatisfy\(\{ \$0 == 1 \}\)/);
  assert.doesNotMatch(owner, /app.windows.firstMatch|XCTAssertEqual\(app.windows.count, 1\)/);
});

const receiptSource = readFileSync('apps/mobile/e2e/classificationLayoutReceipt.tsx', 'utf8');
const pureSource = receiptSource.slice(
  receiptSource.indexOf('export function classificationLayoutFields'),
  receiptSource.indexOf('/** Explicit taps'),
);
const { classificationLayoutFields } = await import(
  'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(pureSource)).toString('base64')
);
test('receipt preserves actual native dimensions and category but discards unrelated payload', () => {
  const result = classificationLayoutFields({
    windowGeometry: {
      windowBounds: { x: 0, y: 0, width: 429, height: 647, privateText: 'secret' },
      safeAreaInsets: { top: 57, right: 0, bottom: 34, left: 0 },
      sampleStartedAtMs: 101,
      sampleEndedAtMs: 102,
      dockControls: {
        contentSizeCategory: 'UICTContentSizeCategoryAccessibilityXXXL',
        visibleKeyWindowCount: 1,
        windowID: 'view-12',
        sceneID: 'view-9',
        windowFrameInScreen: { x: 0, y: 0, width: 429, height: 647 },
        controls: ['private'],
      },
      transcript: 'private',
    },
  });
  assert.equal(result.windowBounds.width, 429);
  assert.equal(result.contentSizeCategory, 'UICTContentSizeCategoryAccessibilityXXXL');
  assert.equal(result.safeAreaInsets.bottom, 34);
  assert.equal(result.sampleStartedAtMs, 101);
  assert.equal(result.windowID, 'view-12');
  assert.equal(result.sceneID, 'view-9');
  assert.ok(!JSON.stringify(result).includes('private'));
});
test('missing observations remain missing, never assumed Duo or XXXL', () => {
  assert.equal(classificationLayoutFields(undefined).contentSizeCategory, null);
  assert.deepEqual(classificationLayoutFields({}).windowBounds, {});
  const missing = classificationLayoutFields({
    windowGeometry: { dockControls: { windowID: 'view-0', sceneID: 'private label' } },
  });
  assert.equal(missing.windowID, null);
  assert.equal(missing.sceneID, null);
  assert.deepEqual(
    classificationLayoutFields({
      windowGeometry: { windowBounds: { width: Infinity, height: '647' } },
    }).windowBounds,
    {},
  );
});

test('staged receipt opts into the existing identity-gated native window traits', () => {
  const bridge = readFileSync('apps/mobile/ios/OrotMobile/TestControl.swift', 'utf8');
  const native = readFileSync(
    'apps/mobile/ios/OrotMobile/NavigationGeometryTestObservation.swift',
    'utf8',
  );
  const flag = bridge.match(
    /NavigationGeometryTestObservation\.snapshot\(identity: UserDefaults\.standard\.string\(forKey: "([^"]+)"\) == "YES"/,
  )[1];
  assert.equal(flag, 'OROT_TEST_NAVIGATION_FOCUS_OBSERVATION');
  assert.ok(native.includes('guard let identity else { return geometrySnapshot(identity: nil) }'));
  assert.ok(native.includes('result["dockControls"] ='));
  const launch = swift.slice(
    swift.indexOf('let fixture = ClassificationConsentUITestSupport.launch'),
    swift.indexOf('defer { ClassificationConsentUITestSupport.cleanup'),
  );
  assert.ok(
    launch.includes(`"-${flag}", "YES"`),
    'the scalar receipt requires the existing native identity opt-in',
  );
  const support = readFileSync(
    'apps/mobile/ios/OrotUITests/DisclosureLayoutUITestObservations.swift',
    'utf8',
  );
  assert.ok(!support.includes(flag), 'do not enable this opt-in for unrelated fixture launches');
  for (const guard of [
    'XCTUnwrap(report["dockSampleStartedAtMs"] as? Double)',
    'XCTAssertGreaterThanOrEqual(dockStarted, ended)',
    'XCTAssertEqual(report["visibleKeyWindowCount"] as? Int, 1)',
  ])
    assert.ok(owner.includes(guard));
});
