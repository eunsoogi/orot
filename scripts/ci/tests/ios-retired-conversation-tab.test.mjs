import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// Overview is the single Conversation home (#2752). Native UI tests must reach Conversation
// through Overview; the retired standalone tab may only appear in an absence assertion (#3856).
// The policy reads whole files as Swift tokens, so line breaks, spacing, comments and argument
// order cannot hide an entry.
const root = new URL('../../../apps/mobile/ios/', import.meta.url);
const directories = ['OrotUITests', 'OrotMobile'];
const RETIRED = '"navigation-tab-conversation"';
const TAB = '"conversation"';
const tabCalls = ['openTab', 'openOverflowTab'];

/**
 * Drop comments, collapse whitespace outside string literals to a single space between identifier
 * characters, and join adjacent plain literals. `lines` maps each kept character to its source line.
 */
export function normalizeSwift(source) {
  const out = [];
  let line = 1;
  let gap = false;
  const keep = (value) => {
    if (gap && /\w/.test(value[0]) && /\w/.test(out.at(-1)?.char ?? ''))
      out.push({ char: ' ', line });
    gap = false;
    for (const char of value) {
      out.push({ char, line });
      if (char === '\n') line += 1;
    }
  };
  for (let i = 0; i < source.length;) {
    if (source.startsWith('//', i)) {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (source.startsWith('/*', i)) {
      let depth = 0;
      do {
        if (source.startsWith('/*', i)) ((depth += 1), (i += 2));
        else if (source.startsWith('*/', i)) ((depth -= 1), (i += 2));
        else ((line += source[i] === '\n' ? 1 : 0), (i += 1));
      } while (depth > 0 && i < source.length);
      gap = true;
    } else if (source[i] === '"') {
      const quote = source.startsWith('"""', i) ? '"""' : '"';
      let end = i + quote.length;
      while (end < source.length && !source.startsWith(quote, end))
        end += source[end] === '\\' ? 2 : 1;
      keep(source.slice(i, end + quote.length));
      i = end + quote.length;
    } else if (/\s/.test(source[i])) {
      if (source[i] === '\n') line += 1;
      gap = true;
      i += 1;
    } else {
      keep(source[i]);
      i += 1;
    }
  }
  let text = out.map((entry) => entry.char).join('');
  let lines = out.map((entry) => entry.line);
  // "navigation-tab-" + "conversation" is the same literal as "navigation-tab-conversation".
  for (let m; (m = /"(?:[^"\\]|\\[^(])*"\+"/.exec(text));) {
    const cut = m.index + m[0].length - 3;
    text = text.slice(0, cut) + text.slice(cut + 3);
    lines = [...lines.slice(0, cut), ...lines.slice(cut + 3)];
  }
  return { text, lines };
}

/** Index after the parenthesis or bracket group that opens at `open`. */
function closing(text, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '"') {
      const quote = text.startsWith('"""', i) ? '"""' : '"';
      i += quote.length;
      while (i < text.length && !text.startsWith(quote, i)) i += text[i] === '\\' ? 2 : 1;
      i += quote.length - 1;
    } else if (pairs[text[i]]) stack.push(pairs[text[i]]);
    else if (text[i] === stack.at(-1) && (stack.pop(), stack.length === 0)) return i + 1;
  }
  return text.length;
}

const absence = (name) =>
  new RegExp(
    `XCTAssertFalse\\((?:UITestConditions\\.element|node)\\(app,${name}\\)\\.exists[,)]`,
    'g',
  );

export function retiredConversationTabEntries(source) {
  const { text, lines } = normalizeSwift(source);
  const findings = [];
  const report = (index, reason) => findings.push(`${lines[index] ?? 0}: ${reason}`);
  const allowed = [...text.matchAll(absence(RETIRED))].map((m) => [m.index, m.index + m[0].length]);
  for (const match of text.matchAll(/"navigation-tab-conversation"/g))
    if (!allowed.some(([from, to]) => from <= match.index && match.index < to))
      report(match.index, 'references navigation-tab-conversation outside an absence assertion');
  // Names bound to the retired tab id or name, including loop variables over a literal list.
  const aliases = new Set();
  for (const m of text.matchAll(/(?<!\w)(?:let|var) (\w+)(?::String)?=("conversation")/g))
    if (m[2] === TAB) aliases.add(m[1]);
  for (const m of text.matchAll(/(?<!\w)for (\w+) in\[/g)) {
    const list = text.slice(m.index + m[0].length - 1, closing(text, m.index + m[0].length - 1));
    if (!list.includes(TAB)) continue;
    const bodyStart = m.index + m[0].length - 1 + list.length;
    const body = text.slice(bodyStart, closing(text, bodyStart));
    const dynamic = `"navigation-tab-\\(${m[1]})"`;
    const uses = body.split(dynamic).length - 1;
    const absences = [...body.matchAll(absence(dynamic.replace(/[\\()]/g, '\\$&')))].length;
    if (uses > absences) report(bodyStart, `uses ${m[1]} = "conversation" as a root tab id`);
    aliases.add(m[1]);
  }
  for (const call of tabCalls)
    for (const m of text.matchAll(new RegExp(`(?<![\\w])${call}\\(`, 'g'))) {
      const open = m.index + call.length;
      const args = text.slice(open, closing(text, open));
      const tokens = args.match(/"(?:[^"\\]|\\.)*"|\w+/g) ?? [];
      if (tokens.some((token) => token === TAB || aliases.has(token)))
        report(m.index, `opens the retired conversation tab through ${call}`);
    }
  for (const m of text.matchAll(/"navigation-tab-\\\("conversation"\)"/g))
    report(m.index, 'interpolates the retired conversation tab id');
  for (const m of text.matchAll(/\("conversation",\[/g))
    report(m.index, 'lists conversation as a root tab case');
  for (const m of text.matchAll(/"conversation":"/g))
    report(m.index, 'maps a conversation root tab label');
  for (const m of text.matchAll(/"대화\s*탭"/g))
    report(m.index, 'expects the retired conversation tab label');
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
  const absences = sources.filter(([, source]) => source.includes(RETIRED));
  assert.equal(absences.length, 4, 'Only the four known absence assertions keep the retired id');
});

test('the shared helper reaches Conversation through Overview and asserts the retired tab is absent', () => {
  const helper = readFileSync(
    new URL('OrotUITests/NavigationRootBoundaryUITestConditions.swift', root),
    'utf8',
  );
  const { text } = normalizeSwift(helper);
  for (const body of [
    'static func assertNoConversationTab(_ app:XCUIApplication){XCTAssertFalse(UITestConditions.element(app,"navigation-tab-conversation").exists,app.debugDescription)}',
    'static func openOverviewConversation(_ app:XCUIApplication)throws{try openTab(app,"overview",markers:["rag-conversation-screen"])assertNoConversationTab(app)}',
    'static func overviewConversationAction(_ app:XCUIApplication)throws->NavigationAction{assertNoConversationTab(app)return try navigationAction(app,"navigation-tab-overview")}',
  ])
    assert.ok(text.includes(body), body);
});

const rejected = [
  'try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])',
  // The call layout of RecordsHubUITests.swift, split over lines (#3864 review).
  'try NavigationUITestConditions.openTab(\n    app,\n    "conversation",\n    markers: ["rag-conversation-screen"],\n)',
  'try NavigationUITestConditions.openTab(\n    app, // root\n    /* tab */ "conversation"\n    , markers: ["rag-conversation-screen"])',
  'try openTab(markers: ["rag-conversation-screen"], app, "conversation")',
  'try openTab(app,"conversation",markers:["rag-conversation-screen"])',
  'if try !NavigationPageActionUITestConditions.openOverflowTab(\n    app,\n    tab: "conversation"\n) {}',
  'let tab = "conversation"\ntry NavigationUITestConditions.openTab(app, tab, markers: ["rag-conversation-screen"])',
  'for tab in ["conversation"] {\n    try NavigationUITestConditions.tapNavigation(app, "navigation-tab-\\(tab)")\n}',
  'let rail = try NavigationUITestConditions.navigationAction(app, "navigation-tab-conversation").toolbar',
  'let rail = try NavigationUITestConditions.navigationAction(\n    app,\n    "navigation-tab-conversation"\n).toolbar',
  'try NavigationUITestConditions.tapNavigation(app, "navigation-tab-" + "conversation")',
  'try NavigationUITestConditions.tapNavigation(app, "navigation-tab-\\("conversation")")',
  'XCTAssertTrue(UITestConditions.element(app, "navigation-tab-conversation").waitForExistence(timeout: 5))',
  'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").waitForExistence(timeout: 5))',
  'let removedTab = UITestConditions.element(app, "navigation-tab-conversation")\nremovedTab.tap()',
  'try captureBoundary(app, navigationID: "navigation-tab-conversation", name: "root", testCase: self)',
  '("conversation", ["rag-conversation-screen"], "대화 탭"),',
  'let labels = ["overview": "한눈에 탭", "conversation": "대화 탭"]',
  'try focusWithVoiceOver(control, expected: "대화 탭", service: service)',
];
const accepted = [
  'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)',
  'XCTAssertFalse(node(app, "navigation-tab-conversation").exists, app.debugDescription)',
  'XCTAssertFalse(\n    UITestConditions.element(\n        app,\n        "navigation-tab-conversation"\n    ).exists\n)',
  'for tab in ["conversation", "home"] {\n    XCTAssertFalse(UITestConditions.element(app, "navigation-tab-\\(tab)").exists)\n}',
  'try NavigationUITestConditions.openOverviewConversation(app)',
  'try NavigationUITestConditions.openTab(\n    app,\n    "overview",\n    markers: ["rag-conversation-screen"],\n)',
  '// Overview replaced openTab(app, "conversation") and "대화 탭" (#2752).',
  'XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")))',
];

test('the policy rejects reintroduced conversation tab entries in any layout', () => {
  for (const entry of rejected)
    assert.notDeepEqual(retiredConversationTabEntries(entry), [], entry);
});

test('the policy keeps absence assertions and Overview entries in any layout', () => {
  for (const entry of accepted) assert.deepEqual(retiredConversationTabEntries(entry), [], entry);
});
