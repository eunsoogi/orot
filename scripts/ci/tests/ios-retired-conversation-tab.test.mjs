import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// Overview is the single Conversation home (#2752). Native UI tests must reach Conversation
// through Overview; the retired standalone tab may only appear in an absence assertion (#3856).
const root = new URL('../../../apps/mobile/ios/', import.meta.url);
const directories = ['OrotUITests', 'OrotMobile'];
const allowedAbsence =
  /XCTAssertFalse\((?:UITestConditions\.element|node)\(app, "navigation-tab-conversation"\)\.exists\b/;
const entryPatterns = [
  [/openTab\([^)]*"conversation"/, 'opens the retired conversation tab by name'],
  [/openOverflowTab\([^)]*tab: "conversation"/, 'opens the retired conversation tab from More'],
  [/\("conversation",\s*\[/, 'lists conversation as a root tab case'],
  [/"conversation":\s*"/, 'maps a conversation root tab label'],
  [/"대화 탭"/, 'expects the retired conversation tab label'],
];

export function retiredConversationTabEntries(source) {
  const findings = [];
  source.split('\n').forEach((line, index) => {
    if (line.includes('navigation-tab-conversation') && !allowedAbsence.test(line))
      findings.push(
        `${index + 1}: references navigation-tab-conversation outside an absence assertion`,
      );
    for (const [pattern, reason] of entryPatterns)
      if (pattern.test(line)) findings.push(`${index + 1}: ${reason}`);
  });
  return findings;
}

function swiftSources() {
  return directories.flatMap((directory) =>
    readdirSync(new URL(`${directory}/`, root))
      .filter((name) => name.endsWith('.swift'))
      .map((name) => [
        `${directory}/${name}`,
        readFileSync(new URL(`${directory}/${name}`, root), 'utf8'),
      ]),
  );
}

test('native sources never enter Conversation through the retired root tab', () => {
  const sources = swiftSources();
  assert.ok(sources.length > 100, 'The native source scan must read the real UI test target');
  const findings = sources.flatMap(([path, source]) =>
    retiredConversationTabEntries(source).map((finding) => `${path}:${finding}`),
  );
  assert.deepEqual(findings, []);
});

test('the shared helper reaches Conversation through Overview and asserts the retired tab is absent', () => {
  const helper = readFileSync(
    new URL('OrotUITests/NavigationRootBoundaryUITestConditions.swift', root),
    'utf8',
  );
  const absent = helper.slice(helper.indexOf('static func assertNoConversationTab'));
  assert.match(
    absent,
    /^static func assertNoConversationTab\(_ app: XCUIApplication\) \{\s*XCTAssertFalse\(UITestConditions\.element\(app, "navigation-tab-conversation"\)\.exists/,
  );
  const open = helper.slice(helper.indexOf('static func openOverviewConversation'));
  assert.match(
    open,
    /^static func openOverviewConversation\(_ app: XCUIApplication\) throws \{\s*try openTab\(app, "overview", markers: \["rag-conversation-screen"\]\)\s*assertNoConversationTab\(app\)/,
  );
  const action = helper.slice(helper.indexOf('static func overviewConversationAction'));
  assert.match(
    action,
    /^static func overviewConversationAction\(_ app: XCUIApplication\) throws -> NavigationAction \{\s*assertNoConversationTab\(app\)\s*return try navigationAction\(app, "navigation-tab-overview"\)/,
  );
});

test('the policy rejects a reintroduced conversation tab entry and keeps absence assertions', () => {
  for (const entry of [
    'try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])',
    'let rail = try NavigationUITestConditions.navigationAction(app, "navigation-tab-conversation").toolbar',
    'try NavigationUITestConditions.tapNavigation(app, "navigation-tab-conversation")',
    'XCTAssertTrue(UITestConditions.element(app, "navigation-tab-conversation").waitForExistence(timeout: 5))',
    'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").waitForExistence(timeout: 5))',
    'try captureBoundary(app, navigationID: "navigation-tab-conversation", name: "root", testCase: self)',
    '("conversation", ["rag-conversation-screen"], "대화 탭"),',
    'let labels = ["overview": "한눈에 탭", "conversation": "대화 탭"]',
    'try focusWithVoiceOver(control, expected: "대화 탭", service: service)',
  ])
    assert.notDeepEqual(retiredConversationTabEntries(entry), [], entry);
  for (const absence of [
    'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)',
    'XCTAssertFalse(node(app, "navigation-tab-conversation").exists, app.debugDescription)',
    'try NavigationUITestConditions.openOverviewConversation(app)',
  ])
    assert.deepEqual(retiredConversationTabEntries(absence), [], absence);
});
