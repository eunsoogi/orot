import assert from 'node:assert/strict';
import test from 'node:test';
import { createActionResolver } from '../user-feature-list.mjs';
import { readAppSource } from '../user-feature-source.mjs';

const read = (text, options) => readAppSource([{ path: 'a.tsx', text }], options);
/** Resolve one recorded identifier against product code, and optionally the code of tests. */
const nameIn = (product, tests = '') => {
  const source = read(product);
  const { handed } = source;
  const resolve = createActionResolver(source, read(tests, { strict: true, handed }));
  return (id) => {
    const name = resolve(`diet › button › #${id}`);
    return name && name.replace('diet › button › #', '');
  };
};

test('identifiers are named as product code writes them, without record keys', () => {
  const name = nameIn(
    `const a = <A testID="meal-save" />; const b = <A testID={\`meal-row-\${id}\`} />;
     const c = <A testID={\`meal-row-\${id}-open\`} />; const tab = 'diet';
     const d = ({ testID }) => <A testID={\`\${testID}-tick\`} />;
     const e = ({ testID }) => <A testID={\`\${testID}-\${key}\`} />;`,
    `<A testID="simulated-chart" />; <A testID="save" />; <A testID="diet" />; <A testID="own" />;`,
  );
  for (const [seen, expected] of [
    ['meal-save', 'meal-save'],
    ['meal-row-*', 'meal-row-*'],
    ['meal-row-soup', 'meal-row-*'],
    ['meal-row-*-open', 'meal-row-*-open'],
    ['meal-save-tick', 'meal-save-tick'],
    ['meal-row-soup-tick', 'meal-row-*-tick'],
    ['meal-row-*-soup-*', 'meal-row-*'],
  ])
    assert.equal(name(seen), expected);
  // A stand-in that only a test draws is not an action of the app.
  for (const standIn of ['simulated-chart', 'save', 'diet', 'diet-tick', 'own-tick'])
    assert.equal(name(standIn), null, standIn);
  assert.equal(name('unknown'), undefined);
});

test('identifiers keep their names however the expression joins them', () => {
  for (const [expression, seen, expected] of [
    ["'record-choice-' + row.key", 'record-choice-health_observation', 'record-choice-*'],
    ["'record-' + index + '-value'", 'record-*-value', 'record-*-value'],
    ["'record-' + index + (first ? '-high' : '-low')", 'record-*-low', 'record-*-low'],
    ["`panel-${kind === 'a' ? 'one' : 'two'}-${id}`", 'panel-two-x', 'panel-two-*'],
    ["isNew ? 'meal-new' : `meal-${id}`", 'meal-soup', 'meal-*'],
    ['given ?? `meal-photo-${id}`', 'meal-photo-soup', 'meal-photo-*'],
    ["show && 'meal-shown'", 'meal-shown', 'meal-shown'],
    ["kind + '-feature-model'", 'diet-feature-model', '*-feature-model'],
    ['closeId', 'sheet-close-soup', 'sheet-close-*'],
    ['names[kind]', 'meal-party', 'meal-party'],
    ['bodyId(message)', 'reply-body-soup', 'reply-body-*'],
    ['(id) => `filter-${id}`', 'filter-soup', 'filter-*'],
  ]) {
    const name = nameIn(
      `const names = { party: 'meal-party', manual: 'meal-manual' };
       function bodyId(message) { return idOf('reply-body', message.id); }
       const idOf = (base, id) => \`\${base}-\${id}\`;
       function Row({ row, id, kind }) {
         const closeId = 'sheet-close-' + id;
         return <A testID={${expression}} />;
       }`,
    );
    assert.equal(name(seen), expected, expression);
  }
  const object = nameIn(
    'function f(id) { const testID = `sheet-close-${id}`; return { testID }; }',
  );
  assert.equal(object('sheet-close-soup'), 'sheet-close-*');
});

test('an identifier that a component takes from another property is followed', () => {
  const row = 'const Row = ({ item }) => <A testID={item.id} />; const id = `other-${a}`;';
  const name = nameIn(
    `${row} const row = <Row item={{ id: \`sync-row-\${kind}\`, kind: \`kind-\${b}\` }} />;`,
    `<Row item={{ id: 'sample' }} />;`,
  );
  assert.equal(name('sync-row-sleep'), 'sync-row-*');
  assert.equal(name('kind-sleep'), undefined);
  // The test hands its own value to the component.
  assert.equal(name('sample'), null);
});

test('an identifier that cannot be read is reported instead of being left out', () => {
  const unreadable = (expression) => read(`<A testID={${expression}} />`).unreadable;
  assert.deepEqual(unreadable('makeId(row)'), ['makeId(row) in a.tsx']);
  assert.deepEqual(unreadable('`${a}-${b}`'), ['`${a}-${b}` in a.tsx']);
  for (const known of ["'meal'", 'undefined', 'testID', 'props.testID', 'row.id', "''"])
    assert.deepEqual(unreadable(known), [], known);
});

test('a sheet has the name of the component that opens it, not of its file', () => {
  const { sheets, unreadable } = read(
    `import { Modal, View as Box } from 'react-native';
     import { Modal as Frame } from 'react-native';
     export function ChooserModal() { const body = () => <Frame>{x}</Frame>; return body(); }
     const Editor = memo(forwardRef((props, ref) => <Modal />));
     function NavigationModal() { return <Modal />; }`,
  );
  assert.deepEqual(sheets.sort(), ['ChooserModal', 'Editor']);
  assert.deepEqual(unreadable, []);
  const hidden = read(`import { Modal } from 'react-native'; const Part = wide ? Modal : View;`);
  assert.deepEqual(hidden.unreadable, ['the use of Modal in a.tsx']);
});
