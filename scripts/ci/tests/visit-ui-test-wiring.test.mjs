import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const source = (path) => readFileSync(new URL(path, root), 'utf8');
const uiTest = (name) => source(`apps/mobile/ios/OrotUITests/${name}`);
const swift = readdirSync(new URL('apps/mobile/ios/OrotUITests/', root)).filter((name) =>
  name.endsWith('.swift'),
);

test('the documented Visit retry variable reaches the native test that reads it', () => {
  const [, variable] = uiTest('ConversationVisitRetryUITests.swift').match(
    /processInfo\.environment\["(OROT_TEST_VISIT_RETRY_[A-Z_]+)"\]/iu,
  );
  // xcodebuild strips only the TEST_RUNNER_ prefix, so a shortened name silently selects the other mode.
  const documented = [
    ...source('docs/development.md').matchAll(/TEST_RUNNER_(OROT_[A-Z_]*VISIT_RETRY[A-Z_]*)=1/gu),
  ].map((match) => match[1]);
  assert.deepEqual(documented, [variable]);
});

test('the Visit retry diagnostic waits for a natural expiry only when that is requested', () => {
  const helper = uiTest('ConversationVisitRetryUITests.swift');
  // XCTest holds a background assertion on the app, so the OS does not expire the lease on its own.
  assert.ok(helper.includes('let controlledRelease = !naturalExpiry'));
  assert.ok(helper.includes('"expiry:0 released:1" : "expiry:1 released:0"'));
});

test('the prepared question journey scrolls the transcript beside its floating composer', () => {
  const journey = uiTest('ConversationVisitPreparationUITests.swift');
  assert.ok(journey.includes('FormUITestConditions.reveal('));
  // A whole-element swipe can start on the composer input that floats over the transcript and scroll that instead.
  assert.doesNotMatch(journey, /\.swipe(?:Up|Down)\(\)/u);
});

test('the Overview metric reveal also excludes the floating composer', () => {
  assert.ok(
    uiTest('OverviewMetricScrollUITestConditions.swift').includes(
      'FormUITestConditions.unobstructedScrollFrame($0, target:',
    ),
  );
});

test('native tests find Select All in either system language and explain a miss', () => {
  // One hard-coded title passes only while the system happens to use that language.
  assert.deepEqual(
    swift.filter((name) => /menuItems\["(?:Select All|전체 선택)"\]/u.test(uiTest(name))),
    [],
  );
  const helper = uiTest('AppointmentTextSelectionUITests.swift');
  assert.ok(helper.includes('selectAllTitles = ["Select All", "전체 선택"]'));
  for (const reason of [
    'The edit menu did not open',
    'Select All is present but not hittable',
    'The edit menu opened without a known Select All title',
  ]) {
    assert.ok(helper.includes(reason), reason);
  }
});

test('the Overview metric reveal requires a clear card body and native hit testing inside it', () => {
  const reveal = uiTest('OverviewMetricScrollUITestConditions.swift');
  assert.ok(reveal.includes('$0.exists && $0.isHittable && cardFrame'));
  assert.ok(reveal.includes('let reachable = body != nil && target.map {'));
  assert.ok(reveal.includes('OverviewCardTouchPoint.resolve(card: card.identifier, in: viewport'));
  assert.ok(reveal.includes('"overview-metric-summary-sleep"'));
  // The whole card is the drag surface, so no UI test may depend on a separate reorder grip.
  assert.deepEqual(
    swift.filter((name) => /"overview-widget-drag-\w/u.test(uiTest(name))),
    [],
  );
  const overview = (name) => source(`apps/mobile/src/routes/overview/${name}`);
  assert.match(
    overview('OverviewMetricStatusCard.tsx'),
    /testID=\{`overview-metric-summary-\$\{metric\}`\}[^>]*\baccessible\b/u,
  );
});

test('the Sleep card checks read the stage timeline the product draws, with a bounded wait', () => {
  const helper = uiTest('OverviewSleepCardUITestConditions.swift');
  const timeline = source('apps/mobile/src/routes/overview/OverviewSleepStageTimeline.tsx');
  assert.ok(helper.includes('"overview-sleep-interval-core"'));
  assert.ok(timeline.includes('testID={`overview-sleep-interval-${point.stage}`}'));
  assert.ok(helper.includes('"overview-sleep-duration-core"'));
  assert.ok(timeline.includes('testID={`overview-sleep-duration-${stage}`}'));
  // A reading that never appears must fail with its reason instead of using up the outer test timeout.
  assert.match(helper, /guard interval\.waitForExistence\(timeout: \d+\) else/u);
  assert.doesNotMatch(helper, /waitForAppearance/u);
});

test('every chart consumer case passes onboarding itself, so it can run alone or in any order', () => {
  const cases = uiTest('ChartConsumerAcceptanceUITests.swift')
    .split(/\n {4}func (?=test)/u)
    .slice(1);
  assert.equal(cases.length, 4);
  for (const body of cases) {
    const launch = body.indexOf('app.launch()');
    const prepare = body.indexOf('RoutesAppearanceUITestConditions.prepare(app)');
    const [name] = body.split('(');
    assert.ok(launch >= 0 && prepare > launch && prepare < body.indexOf('openTab(app'), name);
  }
});
