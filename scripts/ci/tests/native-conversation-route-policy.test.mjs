import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  allowedAbsences,
  retiredConversationTabFindings,
  scanNativeSources,
  tabSinks,
  usesRetiredConversationTab,
} from '../native-conversation-route-policy.mjs';

const absence =
  'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)';

// Every layout, comment, join, alias, interpolation and loop that reaches the retired tab (#3856).
const rejected = [
  `try NavigationUITestConditions.openTab(
      launch(),
      "conversation",
      markers: ["rag-conversation-screen"],
    )`,
  'try openOverflowTab(launch(reuse: true), tab: "conversation")',
  'try openTab(markers: [], app, "conversation")',
  'if try !NavigationPageActionUITestConditions.openOverflowTab(\n  app,\n  tab: "conversation"\n) {}',
  'try openTab( app, /*x /*y*/ */ "conver" + "sation", markers: [])',
  'try openTab(app, // root\n  "conversation", markers: [])',
  'let tab = "conversation"; try openTab(app, tab, markers: [])',
  'let tab = "conversation"\ntry NavigationUITestConditions.tapNavigation(app, "navigation-tab-\\(tab)")',
  'let tab = "conversation"; try tapNavigation(app,"navigation-tab-" + tab)',
  'let name = "conver" + "sation"\nlet id = "navigation-tab-\\(name)"\n_ = id',
  'let tabs = ["conversation"]; for tab in tabs { try openTab(app, tab, markers: []) }',
  'for tab in ["conversation"] { try tapNavigation(app, "navigation-tab-\\(tab)") }',
  'for (tab, markers) in [("overview", ["a"]), ("conversation", ["b"])] { try openTab(app, tab, markers: markers) }',
  '["overview", "conversation"].forEach { tab in _ = "navigation-tab-\\(tab)" }',
  '[("conversation", "sparkles", true)].map { tab, symbol, isRoot -> [String: Any] in\n  ["testID": isRoot ? "navigation-tab-\\(tab)" : "navigation-back"]\n}',
  'try tapNavigation(app,"navigation-tab-" + "conversation")',
  'try tapNavigation(app, "navigation-tab-\\("conversation")")',
  'let rail = try NavigationUITestConditions.navigationAction(\n  app,\n  "navigation-tab-conversation"\n).toolbar',
  'XCTAssertTrue(UITestConditions.element(app, "navigation-tab-conversation").waitForExistence(timeout: 5))',
  'XCTAssertFalse(node(app, "navigation-tab-conversation").exists); node(app,"navigation-tab-conversation").tap()',
  'try captureBoundary(app, navigationID: "navigation-tab-conversation", name: "root", testCase: self)',
  '("conversation", ["rag-conversation-screen"], "foo")',
  'try focusWithVoiceOver(control, expected: "대화 탭", service: service)',
  // A helper that turns its parameter into a root tab id is a sink like openTab.
  'func visit(_ app: XCUIApplication, root: String) { _ = app.buttons["navigation-tab-\\(root)"] }\nvisit(app, root: "conversation")',
];

// Valid code that names Conversation without entering the retired tab.
const accepted = [
  `try openTab(
      launch(),
      "overview",
      markers: ["rag-conversation-screen"],
    )
    // openTab(launch(), "conversation", markers: [])
    /* Outer /* nested */ let removed = "navigation-tab-conversation" */`,
  'try NavigationUITestConditions.openOverviewConversation(app)',
  'try openTab(app,"overview",markers:["conversation"])',
  'func a(){let tab = "conversation"; print(tab)}\nfunc b(){let tab = "overview"; try openTab(app,tab,markers:[])}',
  'let tab = "conversation"; print(tab)\nfunc b(_ tab: String) throws { try openTab(app, tab, markers: []) }',
  'let tab = "conversation"\nlet other = "overview"\ntry tapNavigation(app, "navigation-tab-\\(other)")',
  'for tab in ["records", "settings"] { _ = try navigationAction(app, "navigation-tab-\\(tab)") }',
  'return ["conversation", "calendar", "voice"].allSatisfy { key in consent[key] == true }',
  'try appointmentEdgeStartupReady(element("rag-conversation-screen"), stage: "conversation")',
  'let canonical = value == "ai" ? "conversation" : value',
  'let id = "navigation-tab-" + unknown',
];

test('the policy rejects reintroduced conversation tab entries in any layout or indirection', () => {
  for (const source of rejected) assert.equal(usesRetiredConversationTab(source), true, source);
});

test('the policy keeps Overview entries and unrelated conversation strings', () => {
  for (const source of accepted)
    assert.deepEqual(retiredConversationTabFindings(source), [], source);
});

test('a helper that joins a tab prefix to its parameter only rejects the retired route', () => {
  const helper = `func visitRoot(_ tab: String) throws {
    try NavigationUITestConditions.tapNavigation(app, "navigation-tab-" + tab)
  }`;
  assert.deepEqual(retiredConversationTabFindings(`${helper}\ntry visitRoot("conversation")`), [
    '4: passes "conversation" to visitRoot',
  ]);
  assert.deepEqual(retiredConversationTabFindings(`${helper}\ntry visitRoot("overview")`), []);
  assert.equal(
    usesRetiredConversationTab(`${helper}\nlet destination = "conver" + "sation"
      try visitRoot(/* root */ destination)`),
    true,
  );
  assert.equal(
    usesRetiredConversationTab(
      `${helper}\ntry ["overview", "conversation"].forEach { try visitRoot($0) }`,
    ),
    true,
  );
  assert.equal(
    usesRetiredConversationTab(
      `${helper}\ntry ["overview", "records"].forEach { try visitRoot($0) }`,
    ),
    false,
  );
});

test('helper joins follow whole expressions and local bindings without matching unrelated strings', () => {
  const helper = `func visitRoot(_ tab: String) throws {
    let prefix = "navigation-" + /* layout */ "tab-"
    let alias = tab
    try tapNavigation(app, prefix +
      alias)
  }`;
  assert.equal(usesRetiredConversationTab(`${helper}\ntry visitRoot("conversation")`), true);
  assert.equal(usesRetiredConversationTab(`${helper}\ntry visitRoot("overview")`), false);
  const grouped = 'func visit(_ tab: String) { print(("navigation-" + "tab-") + (tab)) }';
  assert.equal(usesRetiredConversationTab(grouped + '\nvisit("conversation")'), true);
  assert.equal(usesRetiredConversationTab(grouped + '\nvisit("overview")'), false);
  assert.equal(
    usesRetiredConversationTab(`func log(_ tab: String) {
      print("navigation-tab-" + tab + "-description")
    }
    log("conversation")`),
    false,
  );
});

test('only the tab argument propagates through a forwarding helper', () => {
  const helper = `func relay(_ app: XCUIApplication, _ root: String) throws {
    let tab = root
    try openTab(app, tab, markers: ["conversation"])
  }`;
  assert.deepEqual(
    tabSinks([helper]).filter((s) => s.name === 'relay'),
    [{ name: 'relay', label: null, position: 1 }],
  );
  assert.equal(usesRetiredConversationTab(helper + '\ntry relay(app, "conversation")'), true);
  assert.equal(usesRetiredConversationTab(helper + '\ntry relay(app, "overview")'), false);
});

test('only the pinned absence assertions may name the retired identifier, and they must remain', () => {
  assert.equal(usesRetiredConversationTab(absence, 'NavigationUITestConditions.swift'), false);
  assert.equal(usesRetiredConversationTab(absence, 'Unexpected.swift'), true);
  assert.equal(
    usesRetiredConversationTab(`${absence}\n// ${absence}`, 'NavigationUITestConditions.swift'),
    false,
  );
  // Commenting out the shared assertion is itself a failure.
  assert.deepEqual(
    retiredConversationTabFindings(`// ${absence}`, 'NavigationUITestConditions.swift'),
    [
      `0: misses the shared absence assertion ${allowedAbsences['NavigationUITestConditions.swift']}`,
    ],
  );
  assert.equal(
    usesRetiredConversationTab(
      'XCTAssertNil(visibleView("navigation-tab-conversation"))',
      'NavigationLayoutIntegrationTests.swift',
    ),
    false,
  );
});

test('the native UI, integration and app sources pass and the CI gate runs the policy', () => {
  assert.deepEqual(scanNativeSources(), []);
  const workflow = readFileSync(
    new URL('../../../.github/workflows/policy-check.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /run: node scripts\/ci\/native-conversation-route-policy\.mjs/);
});
