import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formReplaceBody } from '../form-replace-body.mjs';

const root = new URL('../../../apps/mobile/ios/OrotUITests/', import.meta.url);
const source = (name) => readFileSync(new URL(name, root), 'utf8');

test('form reveal and both focused checks apply measured action-button exclusions', () => {
  const helper = source('FormUITestConditions.swift');
  // This guards the real helper wiring; native geometry assertions remain in the registered Swift test.
  assert.ok(
    helper.includes(
      'unobstructedScrollFrame(scrollFrame, target: targetFrame, in: app, excluding: target.exists ? target.identifier : nil)',
    ),
  );
  assert.ok(
    helper.includes(
      'unobstructedScrollFrame(scrollFrame, target: inputFrame, in: app, excluding: input.identifier)',
    ),
  );
  assert.ok(
    helper.includes(
      'unobstructedScrollFrame(actualScrollFrame, target: actualInputFrame, in: app, excluding: input.identifier)',
    ),
  );
  assert.equal((helper.match(/scroll: unobstructedFrame/g) ?? []).length, 2);
  assert.ok(helper.includes('scroll: actualUnobstructedFrame'));
  assert.ok(helper.includes('controls ?? navigationControlFrames(app, excluding: identifier)'));
  assert.ok(
    helper.includes(
      '.filter { $0.exists && $0.isHittable && (identifier == nil || identifier?.isEmpty == true || $0.identifier != identifier) }.map(\\.frame)',
    ),
  );
  assert.ok(helper.includes('"conversation-floating-composer-overlay"'));
  assert.ok(helper.includes('FormScrollGeometry.floatingComposerOcclusion('));
  assert.ok(
    helper.includes(
      'composer.descendants(matching: .any).matching(identifier: $0).firstMatch.exists',
    ),
  );
  assert.ok(helper.includes('FormScrollGeometry.unobstructedScrollFrame(scroll, target: target'));
});

test('form reveal clears the floating assistant identity and retry failures stay bounded', () => {
  const helper = source('FormUITestConditions.swift');
  assert.ok(helper.includes('UITestConditions.element(app, "assistant-floating-identity")'));
  assert.ok(helper.includes('guard let target, identity.exists else { return usable }'));
  assert.ok(helper.includes('scrollFrame(usable, below: identity.frame, for: target'));
  assert.ok(helper.includes('return cleared == usable || identity.isHittable ? cleared : usable'));

  const support = source('HealthImportWorkoutDeadlineUITestSupport.swift');
  const retry = support.slice(support.indexOf('func retryOverviewWorkoutHeartRate('));
  const steps = [
    'FormUITestConditions.reveal(retry.firstMatch',
    'identity.frame.intersects(retry.firstMatch.frame)',
    'retry.firstMatch.tap()',
    'XCTWaiter.wait(for: [answered], timeout:',
    'XCTAssertFalse(editor.exists',
    'XCTWaiter.wait(for: [settled], timeout:',
    'XCTAssertEqual(label, expected)',
  ].map((step) => retry.indexOf(step));
  assert.ok(steps.every((position, index) => position > (steps[index - 1] ?? -1)));
});

test('registered geometry regression retains occlusion, transparent-gap, keyboard and shifted-window checks', () => {
  const regression = source('FormScrollGeometryUITests.swift');
  for (const expected of [
    'try FormScrollGeometryRegression.verify()',
    'try verifyActionDockOcclusion()',
    'XCTAssertFalse(geometry.contains(movedEditor))',
    'XCTAssertLessThan(drag.end.dy, drag.start.dy)',
    'controls: [beside]), scroll)',
    'controls: []), scroll)',
    'XCTAssertEqual(focused.viewport.maxY, 590)',
  ]) {
    assert.ok(regression.includes(expected), expected);
  }
});

test('Swift parity extraction ignores commentary and fails before compiling incomplete boundaries', () => {
  const form = source('FormUITestConditions.swift');
  const body = formReplaceBody(form);
  assert.ok(body.startsWith('    static func replace('));
  assert.ok(body.includes('private static func recordTiming('));
  assert.ok(!body.includes('static func exposeFocusedInput('));
  assert.ok(!body.includes('private static func navigationControlFrames('));
  const changedComment = form.replace('/// Native buttons', '/// A differently worded note');
  assert.equal(
    formReplaceBody(changedComment).replace('/// A differently worded note', '/// Native buttons'),
    body,
  );
  assert.throws(() =>
    formReplaceBody(form.replace('static func replace(', 'static func missing(')),
  );
  assert.throws(() =>
    formReplaceBody(
      form.replace('private static func navigationControlFrames(', 'private static func missing('),
    ),
  );
  assert.throws(() =>
    formReplaceBody('    private static func navigationControlFrames(\n    static func replace('),
  );
});

test('foreground return waits for runningForeground and settled navigation control geometry', () => {
  const health = source('HealthImportUITests.swift');
  const activateIndex = health.indexOf('app.activate()');
  const waitIndex = health.indexOf('UITestConditions.waitForForeground(app)', activateIndex);
  const navIndex = health.indexOf(
    'NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")',
    waitIndex,
  );
  assert.ok(activateIndex >= 0 && waitIndex > activateIndex && navIndex > waitIndex);

  const nav = source('NavigationRootBoundaryUITestConditions.swift');
  assert.ok(
    nav.includes('FormScrollGeometry.containsNavigationControl(control.frame, in: barFrame)'),
  );
  assert.ok(nav.includes('activeNavigationAction(app, identifier: identifier, query: query)'));
  assert.ok(nav.includes('UITestConditions.wait(for: [ready], on: [query.firstMatch])'));
  assert.ok(nav.includes('NSError(domain: "NavigationUITests", code: 1'));
});
