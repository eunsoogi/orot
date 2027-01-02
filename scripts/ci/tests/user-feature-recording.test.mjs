import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createActionResolver } from '../user-feature-names.mjs';
import { readAppSource } from '../user-feature-source.mjs';

const require = createRequire(import.meta.url);
const { isHidden } = require('../../jest/user-feature-visibility.cjs');
const { createRecorder } = require('../../jest/user-feature-evidence.cjs');

const makeText = (text, parent = null) => ({ text, parent, children: [] });
const makeHost = (type, props = {}, children = [], extra = {}) => {
  const instance = { type, props, children, parent: null, ...extra };
  for (const child of children) child.parent = instance;
  return instance;
};
const activeEntrance = () => ({
  __getValue: () => 0,
  _animation: { __active: true, _toValue: 1 },
});
const makeFiber = (style) => ({
  type: function EntranceWrapper() {},
  memoizedProps: { style },
  return: null,
});

function recordTexts(elements, catalog = { 'overview.title': 'Overview title' }) {
  const recorder = createRecorder();
  recorder.catalog(catalog)['overview.title'];
  for (const element of elements) {
    if (typeof element.text === 'string') recorder.text(element.text, element);
    else recorder.host(element);
  }
  return recorder.result().texts;
}

test('zero opacity remains hidden even under an active entering animation', () => {
  const text = makeText('Overview title');
  const animated = makeHost('View', { style: { opacity: 0 } }, [text], {
    unstable_fiber: { return: makeFiber({ opacity: activeEntrance() }) },
  });
  assert.equal(isHidden(animated), true);
  assert.equal(isHidden(text), true);
  assert.deepEqual(recordTexts([animated, text]), []);
});

test('composite wrapper passing animated style cannot expose static zero-opacity child', () => {
  const text = makeText('Overview title');
  const staticChild = makeHost('View', { style: { opacity: 0 } }, [text]);
  const wrapper = makeHost('View', { style: { opacity: 1 } }, [staticChild], {
    unstable_fiber: { return: makeFiber({ opacity: activeEntrance() }) },
  });
  assert.equal(isHidden(staticChild), true);
  assert.equal(isHidden(text), true);
  assert.deepEqual(recordTexts([wrapper, staticChild, text]), []);
});

test('static zero opacity, idle animated value, display none, and a11y hiding stay hidden', () => {
  const idle = { __getValue: () => 0 };
  const cases = [
    { style: { opacity: 0 } },
    { style: { opacity: 0 }, unstable_fiber: { return: makeFiber({ opacity: idle }) } },
    { style: { display: 'none' } },
    { accessibilityElementsHidden: true },
    { 'aria-hidden': true },
    { importantForAccessibility: 'no-hide-descendants' },
  ];
  for (const props of cases) {
    const { unstable_fiber: fiber, ...hostProps } = props;
    const text = makeText('Overview title');
    const host = makeHost('View', hostProps, [text], fiber ? { unstable_fiber: fiber } : {});
    assert.equal(isHidden(text), true);
    assert.deepEqual(recordTexts([host, text]), []);
  }
});

test('committed visible opacity and initial opacity before fade-out record text', () => {
  const revealedText = makeText('Overview title');
  const revealedHost = makeHost('View', { style: { opacity: 1 } }, [revealedText]);
  assert.equal(isHidden(revealedText), false);
  assert.deepEqual(recordTexts([revealedHost, revealedText]), ['overview.title']);

  const fadeOutText = makeText('Overview title');
  const fadeOutHost = makeHost('View', { style: { opacity: 1 } }, [fadeOutText], {
    unstable_fiber: {
      return: makeFiber({
        opacity: { __getValue: () => 1, _animation: { __active: true, _toValue: 0 } },
      }),
    },
  });
  assert.deepEqual(recordTexts([fadeOutHost, fadeOutText]), ['overview.title']);
});

test('filled TextInput hides placeholder while empty input and accessibilityLabel record', () => {
  const catalog = {
    'field.placeholder': 'Enter note',
    'field.value': 'Saved note',
    'field.label': 'Note field',
  };
  const cases = [
    [{ value: 'Saved note', placeholder: 'Enter note' }, ['field.value']],
    [{ defaultValue: 'Saved note', placeholder: 'Enter note' }, ['field.value']],
    [{ value: '', placeholder: 'Enter note' }, ['field.placeholder']],
    [
      { value: 'Saved note', placeholder: 'Enter note', accessibilityLabel: 'Note field' },
      ['field.label', 'field.value'],
    ],
  ];
  for (const [props, expected] of cases) {
    const recorder = createRecorder();
    const proxy = recorder.catalog(catalog);
    for (const key of Object.keys(catalog)) proxy[key];
    recorder.host(makeHost('TextInput', props));
    assert.deepEqual(recorder.result().texts, expected);
  }

  const multilineChild = makeText('Saved note');
  const multiline = makeHost('RCTMultilineTextInputView', { placeholder: 'Enter note' }, [
    multilineChild,
  ]);
  const recorder = createRecorder();
  const proxy = recorder.catalog(catalog);
  for (const key of Object.keys(catalog)) proxy[key];
  recorder.host(multiline);
  assert.deepEqual(recorder.result().texts, ['field.value']);
});

test('non-UI identifier properties and dereferenced objects are not product controls', () => {
  const product = readAppSource([
    {
      path: 'apps/mobile/src/diet/storage.ts',
      text: `
        export const a = { labTestId: 'diet-export' }.labTestId;
        export const b = { testId: 'diet-export' }.testId;
        export const c = { labTestID: 'diet-export' }.labTestID;
        export const d = { testID: 'diet-export' }.testID;
        export const cfg = { testID: 'diet-export' };
        export const testID = 'diet-export';
        export const latestId = 'diet-export';
        export const lastId = 'diet-export';
      `,
    },
    {
      path: 'apps/mobile/src/diet/Component.tsx',
      text: `export const x = { testID: 'diet-export' }.testID;`,
    },
  ]);
  const tests = readAppSource(
    [
      {
        path: 'apps/mobile/src/navigation/__tests__/Sample.test.tsx',
        text: `export const el = <View testID="diet-export" />;`,
      },
    ],
    { strict: true, handed: product.handed },
  );
  assert.deepEqual(product.forms, []);
  assert.deepEqual(product.unreadable, []);
  const resolve = createActionResolver(product, tests);
  assert.equal(resolve('any screen › button › #diet-export'), null);
});

test('UI descriptors, destructured record maps, indexed maps, and computed id forwarding resolve', () => {
  const product = readAppSource([
    {
      path: 'apps/mobile/src/actions.ts',
      text: `
        export const descriptors = [
          { testID: 'action-press', onPress: () => {} },
          { testID: 'action-label', accessibilityLabel: 'Open' },
          { testID: 'action-symbol', systemImageName: 'plus' },
          { testID: 'action-layout', onLayout: () => {} },
          { testID: 'action-recover', onRecover: () => {} },
          { testID: 'action-save', onSave: () => {} },
          { testID: 'action-handler', onAction: () => {} },
          { testID: 'action-role', accessibilityRole: 'header' },
          { testID: 'action-close', closeAccessibilityLabel: 'Close' },
        ];
      `,
    },
    {
      path: 'apps/mobile/src/Controls.tsx',
      text: `
        const scopeConfig = {
          one: { testId: 'scope-one' },
          two: { testId: 'scope-two' },
        };
        const pillTestIds = { first: 'pill-first', second: 'pill-second' };
        const Picker = ({ selection }) => <View testID={\`feature-\${selection['id']}\`} />;
        export function Controls({ scope, kind }) {
          const { testId } = scopeConfig[scope];
          return (
            <>
              <View testID={testId} />
              <View testID={pillTestIds[kind]} />
              <Picker selection={{ ['id']: 'steps' }} />
            </>
          );
        }
      `,
    },
  ]);
  assert.deepEqual(product.unreadable, []);
  const resolve = createActionResolver(product);
  for (const id of [
    'action-press',
    'action-label',
    'action-symbol',
    'action-layout',
    'action-recover',
    'action-save',
    'action-handler',
    'action-role',
    'action-close',
    'scope-one',
    'scope-two',
    'pill-first',
    'pill-second',
  ]) {
    assert.equal(resolve(`any screen › button › #${id}`), `any screen › button › #${id}`, id);
  }
  assert.equal(resolve('any screen › button › #feature-steps'), 'any screen › button › #feature-*');
  assert.equal(resolve('any screen › button › #unrelated-field'), undefined);
});
