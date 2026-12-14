import { navigationBottomPlan } from '../navigationBottomPlan';
import { navigationWrappedPlan } from '../navigationWrappedPlan';
import type { NavigationGlassAction } from '../NavigationGlassSurface';

const root = ['home', 'records', 'schedule', 'ai', 'settings'].map(
  (id, index): NavigationGlassAction => ({
    id: `tab-${id}`,
    label: id,
    accessibilityLabel: id,
    testID: `tab-${id}`,
    rootTab: true,
    selected: index === 2,
  }),
);
const detail: NavigationGlassAction[] = ['back', 'home'].map(id => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: id,
}));

test('keeps selected root and primary page action direct without shrinking original root targets', () => {
  const plan = navigationBottomPlan({
    width: 390,
    navigation: root,
    navigationWidths: [44, 44, 44, 44, 44],
    pageWidths: [88],
    moreWidth: 44,
  });
  expect(plan).not.toBeNull();
  expect(plan!.navigationIndices).toContain(2);
  expect(plan!.pageIndices).toEqual([0]);
  expect(plan!.overflowNavigation.length).toBeGreaterThan(0);
  const count = plan!.navigationIndices.length + 1;
  const hitWidth = (plan!.navWidth - 32 - (count - 1) * 4) / count;
  expect(hitWidth).toBeGreaterThanOrEqual((390 - 16 - 32 - 16) / 5);
});

test('keeps all four detail controls direct when they fit, and primary before secondary when narrow', () => {
  const full = navigationBottomPlan({
    width: 390,
    navigation: detail,
    navigationWidths: [48, 64],
    pageWidths: [88, 88],
    moreWidth: 52,
  });
  expect(full?.navigationIndices).toEqual([0, 1]);
  expect(full?.pageIndices).toEqual([0, 1]);
  expect(full?.overflowPages).toEqual([]);
  const narrow = navigationBottomPlan({
    width: 320,
    navigation: detail,
    navigationWidths: [48, 64],
    pageWidths: [88, 88],
    moreWidth: 52,
  });
  expect(narrow?.navigationIndices).toContain(0);
  expect(narrow?.pageIndices).toContain(0);
  expect(narrow?.overflowNavigation).toEqual([1]);
  expect(narrow?.overflowPages).toEqual([1]);
});

test('keeps the selected root tab visible when large text requires overflow', () => {
  const plan = navigationBottomPlan({
    width: 390,
    navigation: root,
    navigationWidths: [100, 100, 100, 100, 100],
    pageWidths: [],
    moreWidth: 80,
  });
  expect(plan?.navigationIndices).toContain(2);
  expect(plan?.overflowNavigation.length).toBeGreaterThan(0);
});

test('reports impossible or invalid geometry instead of hiding the primary control', () => {
  expect(
    navigationBottomPlan({
      width: 180,
      navigation: detail,
      navigationWidths: [100, 100],
      pageWidths: [120],
      moreWidth: 80,
    }),
  ).toBeNull();
  expect(
    navigationBottomPlan({
      width: 390,
      navigation: detail,
      navigationWidths: [48, NaN],
      pageWidths: [88],
      moreWidth: 52,
    }),
  ).toBeNull();
});

test('uses the explicitly identified primary page action even when it is not first', () => {
  const plan = navigationBottomPlan({
    width: 320,
    navigation: detail,
    navigationWidths: [48, 64],
    pageWidths: [88, 88],
    moreWidth: 52,
    primaryPageIndices: [1],
  });
  expect(plan?.pageIndices).toContain(1);
  expect(plan?.overflowPages).toEqual([0]);
});

test('reports insufficient space when all explicitly primary actions cannot fit', () => {
  expect(
    navigationBottomPlan({
      width: 320,
      navigation: detail,
      navigationWidths: [48, 64],
      pageWidths: [88, 88],
      moreWidth: 52,
      primaryPageIndices: [0, 1],
    }),
  ).toBeNull();
});

test('keeps selected root and More reachable when measured large-text page actions cannot fit directly', () => {
  const allocation = navigationWrappedPlan(
    {
      width: 382,
      navigation: root.map((action, index) => ({
        ...action,
        selected: index === 3,
      })),
      navigationWidths: [44, 74, 74, 44, 74],
      pageWidths: [190, 151],
      moreWidth: 115,
    },
    [true, true],
    [88, 88],
    44,
  );
  const plan = allocation?.plan;
  expect(plan).not.toBeNull();
  expect(plan?.navigationIndices).toContain(3);
  expect(plan?.pageIndices).toEqual([]);
  expect(plan?.overflowPages).toEqual([0, 1]);
  expect(plan?.overflowNavigation).toContain(0);
  expect(plan!.navWidth).toBeLessThanOrEqual(382 - 16);
});

test('does not move an explicitly primary root action into More', () => {
  expect(
    navigationBottomPlan({
      width: 382,
      navigation: root,
      navigationWidths: [44, 74, 74, 44, 74],
      pageWidths: [190, 151],
      moreWidth: 115,
      primaryPageIndices: [0],
    }),
  ).toBeNull();
});

test('keeps one contextual action trailing with or without Back', () => {
  const plan = (
    navigation: readonly NavigationGlassAction[],
    navigationWidths: readonly number[],
  ) =>
    navigationBottomPlan({
      width: 390,
      navigation,
      navigationWidths,
      pageWidths: [50],
      moreWidth: 50,
    })!;
  const lone = plan([], []);
  const withBack = plan(detail.slice(0, 1), [50]);
  const withHome = plan(detail, [50, 55]);
  expect(lone.pageLeft + lone.pageWidth).toBe(390 - 16 - 20);
  expect(withBack.pageLeft).toBe(lone.pageLeft);
  expect(withHome.pageLeft).toBe(withBack.pageLeft - 55);
});

test('caps the width of the root-only bottom capsule without changing its destinations', () => {
  const plan = navigationBottomPlan({
    width: 669,
    navigation: root,
    navigationWidths: root.map(() => 44),
    pageWidths: [],
    moreWidth: 44,
  });
  expect(plan?.navigationIndices).toEqual([0, 1, 2, 3, 4]);
  expect(plan?.navWidth).toBe(318);
});

test('keeps the same centered tab width on wide Diet without hiding page actions', () => {
  const tabs = root.slice(0, 4);
  const width = 760;
  const input = {
    width,
    navigation: tabs,
    navigationWidths: [48, 48, 56, 50],
    pageWidths: [],
    moreWidth: 48,
  };
  const stock = navigationBottomPlan(input);
  const diet = navigationBottomPlan({
    ...input,
    pageWidths: [48, 48],
    preferCenteredRoot: true,
  });
  expect(diet).toMatchObject({
    centeredRoot: 'beside',
    navWidth: stock?.navWidth,
    navigationIndices: [0, 1, 2, 3],
    pageIndices: [0, 1],
    overflowNavigation: [],
    overflowPages: [],
  });
  for (const compactWidth of [466, 390]) {
    const compact = { ...input, width: compactWidth };
    const baseline = navigationBottomPlan(compact);
    expect(
      navigationBottomPlan({
        ...compact,
        pageWidths: [48, 48],
        preferCenteredRoot: true,
      }),
    ).toMatchObject({
      centeredRoot: 'above',
      navWidth: baseline?.navWidth,
      navigationIndices: [0, 1, 2, 3],
      pageIndices: [0, 1],
    });
  }
  const oversized = navigationBottomPlan({
    ...input,
    width: 466,
    pageWidths: [530, 48],
    preferCenteredRoot: true,
  });
  expect(oversized).toMatchObject({
    centeredRoot: 'above',
    navigationIndices: [0, 1, 2, 3],
    pageIndices: [1],
    overflowNavigation: [],
    overflowPages: [0],
  });
  const tooNarrow = { ...input, width: 230, pageWidths: [48, 48] };
  expect(
    navigationBottomPlan({ ...tooNarrow, preferCenteredRoot: true }),
  ).toEqual(navigationBottomPlan(tooNarrow));
});
