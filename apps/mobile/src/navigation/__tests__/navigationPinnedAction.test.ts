import { navigationBottomPlan } from '../navigationBottomPlan';
import type { NavigationGlassAction } from '../NavigationGlassSurface';
import { splitMeasuredPageActions } from '../navigationPageActionLayout';
import {
  destructiveActionLast,
  pinnedActionIndices,
  splitPageActions,
  withMoreAction,
  type PlacedPageAction,
} from '../navigationPinnedAction';

type Item = PlacedPageAction & { readonly id: string };
const item = (id: string, extra: PlacedPageAction = {}): Item => ({
  id,
  ...extra,
});
const more = item('more');
const remove = item('delete', { destructive: true });
const close = item('close', { keepDirect: true });
const ids = (actions: readonly Item[]) => actions.map(({ id }) => id);
const shown = (actions: readonly Item[], capacity: number) =>
  ids(withMoreAction(splitPageActions(actions, capacity), more));

test('the other actions go into More first and More stands before Delete', () => {
  const actions = [item('save'), item('deny'), item('export'), remove];
  expect(shown(actions, 4)).toEqual(['save', 'deny', 'export', 'delete']);
  expect(shown(actions, 3)).toEqual(['save', 'more', 'delete']);
  expect(shown(actions, 2)).toEqual(['more', 'delete']);
  expect(shown(actions, 1)).toEqual(['more']);
  expect(ids(splitPageActions(actions, 3).overflow)).toEqual([
    'deny',
    'export',
  ]);
  expect(ids(splitPageActions(actions, 1).overflow)).toEqual(ids(actions));
});

test('a first action that must stay wins the place over Delete', () => {
  const actions = [close, item('share'), remove];
  expect(shown(actions, 3)).toEqual(['close', 'share', 'delete']);
  expect(shown([...actions, item('undo')], 3)).toEqual([
    'close',
    'more',
    'delete',
  ]);
  expect(shown([...actions, item('undo')], 4)).toEqual([
    'close',
    'share',
    'delete',
    'undo',
  ]);
  for (const list of [actions, [...actions, item('undo')]])
    expect(shown(list, 2)).toEqual(['close', 'more']);
});

test('an action after a direct Delete overflows without moving it', () => {
  const later = [item('a'), item('b'), item('c')];
  expect(shown([close, remove, ...later], 4)).toEqual([
    'close',
    'delete',
    'a',
    'more',
  ]);
});

test('Delete ends a row that grows from its end; nothing else is reordered', () => {
  const undo = item('undo');
  expect(
    ids(destructiveActionLast([close, item('share'), remove, undo])),
  ).toEqual(['close', 'share', 'undo', 'delete']);
  for (const list of [[close, undo], [remove], [undo, remove]])
    expect(destructiveActionLast(list)).toBe(list);
});

test('measured widths follow the same rule', () => {
  const actions = [item('save'), item('export'), remove];
  const at = (width: number, list = actions) => {
    const split = splitMeasuredPageActions(
      list,
      list.map(() => 48).concat(48),
      width,
      [],
      0,
    );
    return ids(withMoreAction(split, more));
  };
  expect(at(168)).toEqual(['save', 'export', 'delete']);
  expect(at(168, [item('deny'), ...actions])).toEqual([
    'deny',
    'more',
    'delete',
  ]);
  expect(at(108)).toEqual(['more', 'delete']);
  expect(at(107)).toEqual(['more']);
  expect(at(108, [close, ...actions])).toEqual(['close', 'more']);
});

const tabs = ['home', 'diet', 'records', 'ai'].map(
  (id): NavigationGlassAction => ({
    id: `tab-${id}`,
    label: id,
    accessibilityLabel: id,
    testID: id,
    rootTab: true,
    selected: id === 'diet',
  }),
);
/** Diet selection as a bottom row gets it, with or without Undo. */
const selection = (undo: boolean) =>
  destructiveActionLast([
    close,
    item('share'),
    remove,
    ...(undo ? [item('undo')] : []),
  ]);

test('Undo changes neither the row nor the place of Delete beside root tabs', () => {
  const rows = new Set<string | undefined>();
  const deletes = new Set<boolean>();
  for (let width = 280; width <= 960; width += 4) {
    const [without, withUndo] = [false, true].map(undo => {
      const actions = selection(undo);
      const plan = navigationBottomPlan({
        width,
        navigation: tabs,
        navigationWidths: tabs.map(() => 48),
        pageWidths: actions.map(() => 48),
        moreWidth: 48,
        pinnedPageIndices: pinnedActionIndices(actions),
        preferCenteredRoot: true,
      })!;
      return {
        row: plan.centeredRoot,
        direct: plan.pageIndices.map(index => actions[index]!.id),
        overflow: plan.overflowPages.map(index => actions[index]!.id),
      };
    });
    rows.add(without!.row);
    expect(withUndo!.row).toBe(without!.row);
    const kept = without!.direct.includes('delete');
    deletes.add(kept);
    for (const { direct, overflow } of [without!, withUndo!]) {
      expect(direct[0]).toBe('close');
      expect(direct.indexOf('delete')).toBe(kept ? direct.length - 1 : -1);
      expect(['share', 'undo'].filter(id => overflow.includes(id))).toEqual(
        overflow,
      );
    }
  }
  expect([...rows].sort()).toEqual(['above', 'beside']);
  expect(deletes.has(true)).toBe(true);
});

test('a More wider than the actions cannot make Delete come and go', () => {
  const at = (count: number, width: number) => {
    const actions = [
      ...Array.from({ length: count }, (_, index) => item(`${index}`)),
      remove,
    ];
    const plan = navigationBottomPlan({
      width,
      navigation: [],
      navigationWidths: [],
      pageWidths: actions.map(() => 48),
      moreWidth: 120,
      pinnedPageIndices: pinnedActionIndices(actions),
    });
    return plan?.pageIndices.includes(actions.length - 1);
  };
  for (let width = 260; width <= 460; width += 4)
    expect(new Set([1, 2, 3].map(count => at(count, width))).size).toBe(1);
});
