import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  createActionResolver,
  evidenceFindings,
  indexRecords,
  parseList,
  renderList,
  sourceProblems,
  updateList,
} from '../user-feature-list.mjs';
import { declaredScreens } from '../user-features.mjs';

const { createRecorder, textMatcher } = createRequire(import.meta.url)(
  '../../jest/user-feature-evidence.cjs',
);
const table = (header, rows) => `| ${header} | Shown by |\n| --- | --- |\n${rows}\n`;
const LIST = [
  table('Screen', '| `diet` | `diet.test` |'),
  table('Action', '| `diet › button › Add` | `diet.test` |'),
  table('Text key', '| `diet.add` | `diet.test` |\n| `diet.old` | none |'),
].join('\n');
const record = (testFile, screens = [], actions = [], texts = []) => ({
  testFile,
  screens,
  actions,
  texts,
});
const COMPLETE = record('diet.test', ['diet'], ['diet › button › Add'], ['diet.add']);
const index = (...records) => indexRecords(records, new Set(['diet']));
const findings = (...records) => evidenceFindings(parseList(LIST), index(...records));

test('removing a screen, an action or a shown text fails', () => {
  assert.deepEqual(findings(COMPLETE).lost, []);
  for (const [field, message] of [
    ['screens', 'screens: no test shows diet any more; diet.test did'],
    ['actions', 'actions: no test shows diet › button › Add any more; diet.test did'],
    ['texts', 'texts: no test shows diet.add any more; diet.test did'],
  ])
    assert.deepEqual(findings({ ...COMPLETE, [field]: [] }).lost, [message]);
});

test('another test of the run keeps an item, and a test that did not run decides nothing', () => {
  assert.deepEqual(findings(record('diet.test'), { ...COMPLETE, testFile: 'b.test' }).lost, []);
  assert.deepEqual(findings(record('other.test')).lost, []);
});

test('new items are reported without failing', () => {
  const extra = record('new.test', [], ['diet › button › Remove'], ['diet.old']);
  assert.deepEqual(findings(COMPLETE, extra), {
    lost: [],
    news: ['actions: diet › button › Remove is not listed', 'texts: new.test now shows diet.old'],
  });
});

test('the source comparison needs every screen, key and named test', () => {
  const list = parseList(LIST);
  const source = { screens: ['diet'], texts: ['diet.add', 'diet.old'] };
  assert.deepEqual(
    sourceProblems(list, source, () => true),
    [],
  );
  assert.deepEqual(
    sourceProblems(list, { screens: ['meal'], texts: ['diet.add'] }, () => true),
    [
      'screens: meal is missing from the list',
      'screens: diet is listed but was removed',
      'texts: diet.old is listed but was removed',
    ],
  );
  assert.equal(sourceProblems(list, source, () => false).length, 3);
});

test('an update keeps references that hold and picks the most specific test otherwise', () => {
  const evidence = index(
    record('wide.test', ['diet'], ['diet › button › Add'], ['diet.add', 'diet.old']),
    record('narrow.test', [], [], ['diet.old']),
  );
  const source = { screens: ['diet'], texts: ['diet.add', 'diet.old'] };
  const next = updateList(parseList(LIST), source, evidence, () => true);
  assert.equal(next.texts.get('diet.add'), 'diet.test');
  assert.equal(next.texts.get('diet.old'), 'narrow.test');
  const moved = updateList(parseList(LIST), source, evidence, () => false);
  assert.equal(moved.screens.get('diet'), 'wide.test');
  assert.deepEqual(parseList(renderList(LIST, next)), next);
});

test('an action seen without its screen gives way to the row that names the screen', () => {
  const part = record(
    'part.test',
    [],
    ['any screen › button › Add', 'any screen › tab › Week'],
    [],
  );
  const list = parseList(LIST);
  const names = (records) =>
    updateList(list, { screens: ['diet'], texts: [] }, index(...records), () => true).actions;
  assert.deepEqual([...names([part]).keys()], ['diet › button › Add', 'any screen › tab › Week']);
  // A route that only a test declares is not a screen of the app.
  const invented = record('part.test', ['demo'], ['demo › tab › Week'], []);
  assert.ok(names([invented]).has('any screen › tab › Week'));
  // Showing the action on a screen later still proves the row without a screen.
  const loose = { ...list, actions: new Map([['any screen › tab › Week', 'part.test']]) };
  const placed = record('part.test', [], ['diet › tab › Week'], []);
  assert.deepEqual(evidenceFindings(loose, index(placed)).lost, []);
  assert.equal(evidenceFindings(loose, index(record('part.test'))).lost.length, 1);
});

// The recorder sees the same shape that the test renderer keeps for each host element.
function shown(build) {
  const recorder = createRecorder();
  const ko = recorder.catalog({
    'a.add': 'Add meal',
    'a.count': '{count} meals',
    'a.face': 'Visible face',
    'a.hidden': 'Hidden text',
    'a.min': 'min',
    'a.unused': 'Unused text',
  });
  const component = (name, props, parent) => ({
    type: Object.defineProperty(() => {}, 'name', { value: name }),
    memoizedProps: props,
    return: parent,
  });
  const scene = component('NavigationRouteScene', { route: { name: 'diet' } }, null);
  const body = component('NavigationRouteSceneBody', {}, scene);
  const host = (type, props, text, parent = body, inside = null) =>
    recorder.host({
      type,
      props,
      parent: inside,
      children: text ? [{ text }] : [],
      unstable_fiber: { type, memoizedProps: props, return: parent },
    });
  build({ recorder, ko, host, component, body });
  return recorder.result();
}

test('the recorder names actions by catalog text and never by personal data', () => {
  const press = { accessibilityRole: 'button', onClick() {} };
  const result = shown(({ host }) => {
    host('View', press, 'Add meal');
    host('View', { ...press, accessibilityLabel: '3 meals' });
    host('View', { ...press, accessibilityLabel: 'Kim', testID: 'meal-row-12' });
    host('View', { ...press, accessibilityLabel: 'Kim' });
    // The native switch reports only its change.
    host('RCTSwitch', { accessibilityRole: 'switch', accessibilityLabel: 'min', onChange() {} });
  });
  assert.deepEqual(result.screens, ['diet']);
  assert.deepEqual(result.actions, [
    'diet › button › #meal-row',
    'diet › button › Add meal',
    'diet › button › {count} meals',
    'diet › switch › min',
  ]);
});

test('the recorder counts a text only when it is looked up and drawn', () => {
  const result = shown(({ ko, recorder, host, body }) => {
    recorder.text(ko['a.add']);
    recorder.text('minutes');
    // A part that the test keeps hidden shows neither its texts nor its labels.
    const hidden = { props: { accessibilityElementsHidden: true } };
    recorder.text(ko['a.hidden'], { props: {}, parent: hidden });
    // Under a label of its own, a silent part is still on the screen.
    const labelled = { props: { accessibilityLabel: 'Soup' } };
    recorder.text(ko['a.face'], { ...hidden, parent: labelled });
    host('View', { accessibilityLabel: ko['a.hidden'] }, null, body, hidden);
    void [ko['a.min'], ko['a.unused']];
  });
  assert.deepEqual(result.texts, ['a.add', 'a.face']);
});

test('a text matches with any values, and a long value does not slow the search down', () => {
  const label = (template, value) => textMatcher(template, true)(value);
  assert.ok(label('{name}, {count} meals', 'Soup, 3 meals'));
  assert.ok(!label('{name}, {count} meals', 'Soup, 3 meals today'));
  assert.ok(!label('meal meal', 'meal'));
  const drawn = (template, value) => textMatcher(template, false)(value);
  assert.ok(drawn('min', '3 min'));
  assert.ok(!drawn('min', 'minutes'));
  assert.equal(textMatcher('{count}g', false), null);
  const started = performance.now();
  assert.ok(!drawn('{a}{b} of {c}, {d} of {e}: {f} end', ' of , '.repeat(20_000)));
  assert.ok(performance.now() - started < 1_000);
});

test('the recorder skips a hidden root tab and names a sheet by the component that opens it', () => {
  const press = { accessibilityRole: 'button', onClick() {} };
  const result = shown(({ host, component, body }) => {
    host('View', press, 'Add meal', body, { props: { accessibilityElementsHidden: true } });
    const modal = component('Modal', {}, body);
    modal._debugOwner = component('NavigationModal', {}, body);
    modal._debugOwner._debugOwner = component('MealEditor', {}, body);
    host('View', press, 'Add meal', modal);
  });
  assert.deepEqual(result.actions, ['sheet MealEditor › button › Add meal']);
  const part = shown(({ host }) => host('View', press, 'Add meal', null));
  assert.deepEqual(part.actions, ['any screen › button › Add meal']);
});

test('identifiers are named as product code writes them, without record keys', () => {
  const source =
    'testID="meal-save" testID={`meal-row-${id}`} testID={`meal-row-${id}-open`} tab = "diet" ' +
    'testID={`${testID}-tick`}';
  const resolveAction = createActionResolver(source);
  for (const [seen, name] of [
    ['Add', 'Add'],
    ['#meal-save', '#meal-save'],
    ['#meal-row', '#meal-row-*'],
    ['#meal-row-soup', '#meal-row-*'],
    ['#meal-save-tick', '#meal-save-tick'],
    ['#meal-row-soup-open', '#meal-row-*-open'],
  ])
    assert.equal(resolveAction(`diet › button › ${seen}`), `diet › button › ${name}`);
  // A stand-in that only a test draws is not an action of the app.
  for (const standIn of ['#simulated-chart', '#save', '#diet', '#diet-tick', '#own-tick'])
    assert.equal(resolveAction(`diet › button › ${standIn}`), null);
});

test('the declared screens include routes, account routes, tabs and sheets', () => {
  const screens = declaredScreens();
  for (const name of ['recording', 'settings-account-chatgpt', 'root diet', 'sheet MealFoodEditor'])
    assert.ok(screens.includes(name), name);
  assert.equal(new Set(screens).size, screens.length);
});
