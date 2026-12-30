import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createControlNamer, nameControls } from '../user-feature-control-names.mjs';
import { readAppSource } from '../user-feature-source.mjs';

const { ownersOf, withoutValues } = createRequire(import.meta.url)(
  '../../jest/user-feature-owners.cjs',
);
const elementsOf = (text) => readAppSource([{ path: 'a.tsx', text }]).elements;
const read = (text) => {
  const { names, unreadable } = nameControls(elementsOf(text));
  return { names: [...names.values()], unreadable };
};
const BUTTON = `function Button({ title, summary, onPress, testID }) {
  const name = [title, summary].filter(Boolean).join(', ');
  return <Pressable accessibilityLabel={name} onPress={onPress} testID={testID} />;
}`;

test('a control is named by its component and by what the source calls its label', () => {
  const { names, unreadable } = read(`${BUTTON}
    function Row({ item, onOpen }) {
      const title = item.food.name;
      return <Pressable accessibilityLabel={[title, item.energy].join(', ')} onPress={onOpen} />;
    }
    const Tabs = memo(({ tabs }) => tabs.map((tab) => <Pressable onPress={go}><Text>{tab.title}</Text></Pressable>));
    function List({ rows }) {
      return <><Button title={rows.first} onPress={a} /><Button testID="b" title={rows.b} /></>;
    }`);
  assert.deepEqual(names, [
    '<Row title, item.energy>',
    '<Tabs tab.title>',
    // The shared button shows what its caller gives, so the caller names it.
    '<List rows.first>',
  ]);
  assert.deepEqual(unreadable, []);
});

test('moving a control keeps its name', () => {
  const one = '<Pressable accessibilityLabel={a.save} onPress={save} />';
  const two = '<Pressable accessibilityLabel={a.remove} onPress={remove} />';
  const list = (body) => read(`function Panel({ a }) { return <>${body}</>; }`).names.sort();
  assert.deepEqual(list(one + two), ['<Panel a.remove>', '<Panel a.save>']);
  assert.deepEqual(list(`\n\n${two}\n<Text />${one}`), list(one + two));
});

test('the type and then the action tell controls with the same label apart', () => {
  const panel = (body) => read(`function Panel({ item }) { return <>${body}</>; }`);
  assert.deepEqual(
    panel(`<Switch accessibilityLabel={item.label} onValueChange={set} />
      <Slider accessibilityLabel={item.label} onValueChange={set} />`).names,
    ['<Panel Switch item.label>', '<Panel Slider item.label>'],
  );
  assert.deepEqual(
    panel(`<Pressable accessibilityLabel={item.label} onPress={open} />
      <Pressable accessibilityLabel={item.label} onPress={() => remove(item.id)} hitSlop={8} />`)
      .names,
    ['<Panel Pressable item.label> → open', '<Panel Pressable item.label> → remove(item.id)'],
  );
});

test('a control that cannot be named or told apart is reported', () => {
  const problems = (body) =>
    read(`function Panel({ a }) { return <>${body}</>; }`).unreadable.join();
  const row = (label, action) =>
    `<Pressable accessibilityLabel={a.${label}} onPress={() => ${action}} />`;
  assert.match(
    problems(row('one', 'open()') + row('two', 'close()')),
    /difference between .*a\.tsx:1/,
  );
  assert.match(problems(row('one', '1') + row('one', '2')), /the control at a\.tsx:1/);
  assert.equal(problems(row('one', 'open()')), '');
});

const PRODUCT = `${BUTTON}
  function Row({ item }) { return <Pressable accessibilityLabel={item.name} onPress={open} />; }
  function Choices({ all }) {
    return <>{all.map((one) => <Button title={one.label} summary={one.note} onPress={pick} />)}
      <Button title={t('saved')} summary={one.date} onPress={pick} /></>;
  }`;
const PRESSABLE = ['accessibilityLabel', 'onPress'];
const SHARED = ['accessibilityLabel', 'onPress', 'testID'];
const CHOICE = ['onPress', 'summary', 'title'];

test('a recorded control is found by the components that created it', () => {
  const name = createControlNamer(
    elementsOf(PRODUCT),
    elementsOf('function Fake() { return <Own onPress={go} />; }'),
  );
  const host = ['Pressable', 'View', ['onClick', 'style'], []];
  assert.equal(
    name([host, ['Row', 'Pressable', PRESSABLE, []], ['Page', 'Row', ['item'], []]]),
    '<Row item.name>',
  );
  // A list calls the function that creates its rows.
  assert.equal(
    name([host, ['Cell', 'Pressable', PRESSABLE, []], ['Row', 'List', ['data'], []]]),
    '<Row item.name>',
  );
  const choice = (texts) => [
    host,
    ['Button', 'Pressable', SHARED, []],
    ['Choices', 'Button', CHOICE, texts],
  ];
  assert.equal(name(choice([])), '<Choices one.label, one.note>');
  assert.equal(name(choice(['title'])), '<Choices saved, one.date>');
  // Only a test draws these.
  assert.equal(name(choice([]).slice(0, 2)), null);
  assert.equal(name([['Fake', 'Own', ['onPress'], []]]), null);
  assert.equal(name([host]), null);
  // The app draws this one in a way that the source does not show.
  assert.equal(name([['Row', 'Other', ['onPress'], []]]), undefined);
});

test('the record of an unnamed control holds no value of its properties', () => {
  const component = (name) => Object.defineProperty(() => {}, 'name', { value: name });
  const fiber = {
    type: 'View',
    memoizedProps: { onClick() {}, accessibilityLabel: 'Kim' },
    _debugOwner: {
      type: component('Button'),
      memoizedProps: { title: 'Saved', summary: 'Kim' },
      _debugOwner: { type: component('Choices'), memoizedProps: {} },
    },
  };
  assert.deepEqual(
    withoutValues(ownersOf(fiber), (text) => text === 'Saved'),
    [
      ['Button', 'View', ['accessibilityLabel', 'onClick'], []],
      ['Choices', 'Button', ['summary', 'title'], ['title']],
    ],
  );
});
