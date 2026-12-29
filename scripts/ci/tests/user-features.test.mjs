import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  evidenceFindings,
  indexRecords,
  parseList,
  renderList,
  sourceProblems,
  updateList,
} from '../user-feature-list.mjs';
import { declaredScreens, isProductAction } from '../user-features.mjs';

const { createRecorder } = createRequire(import.meta.url)('../../jest/user-feature-evidence.cjs');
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
  const host = (type, props, text, parent = body) =>
    recorder.host({
      type,
      props,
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
  });
  assert.deepEqual(result.screens, ['diet']);
  assert.deepEqual(result.actions, [
    'diet › button › #meal-row',
    'diet › button › Add meal',
    'diet › button › {count} meals',
  ]);
});

test('the recorder counts a text only when it is looked up and drawn', () => {
  const result = shown(({ ko, recorder }) => {
    recorder.text(ko['a.add']);
    recorder.text('minutes');
    void [ko['a.min'], ko['a.unused']];
  });
  assert.deepEqual(result.texts, ['a.add']);
});

test('the recorder skips a hidden root tab and names a sheet by the component that opens it', () => {
  const press = { accessibilityRole: 'button', onClick() {} };
  const result = shown(({ host, component, body }) => {
    const covered = { type: 'View', memoizedProps: { accessibilityElementsHidden: true } };
    host('View', press, 'Add meal', { ...covered, return: body });
    const modal = component('Modal', {}, body);
    modal._debugOwner = component('NavigationModal', {}, body);
    modal._debugOwner._debugOwner = component('MealEditor', {}, body);
    host('View', press, 'Add meal', modal);
  });
  assert.deepEqual(result.actions, ['sheet MealEditor › button › Add meal']);
  const part = shown(({ host }) => host('View', press, 'Add meal', null));
  assert.deepEqual(part.actions, ['any screen › button › Add meal']);
});

test('an identifier that only a test gives to an element is not an action of the app', () => {
  const source = 'testID="meal-save" testID={`meal-row-${id}`}';
  const known = (name) => isProductAction(`diet › button › ${name}`, source);
  assert.deepEqual(['#meal-save', '#meal-row', '#meal-row-soup', 'Add'].map(known), [
    true,
    true,
    true,
    true,
  ]);
  assert.equal(known('#simulated-chart'), false);
});

test('the declared screens include routes, account routes, tabs and sheets', () => {
  const screens = declaredScreens();
  for (const name of ['recording', 'settings-account-chatgpt', 'root diet', 'sheet MealFoodEditor'])
    assert.ok(screens.includes(name), name);
  assert.equal(new Set(screens).size, screens.length);
});
