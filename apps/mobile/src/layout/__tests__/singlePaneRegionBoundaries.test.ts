import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { singlePaneRegion } from '../singlePaneRegion';

// #3381 acceptance table: the 18 boundary cases of the §6.1 pane choice.
type Rect = { x: number; y: number; width: number; height: number };
const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});
const bottom = rect(0, 574, 720, 540);

const pick = (top: Rect, other: Rect) => {
  const chosen = singlePaneRegion([other, top]);
  // The order of the inputs never changes the choice.
  expect(singlePaneRegion([top, other])).toBe(chosen);
  return chosen === top ? 'first' : 'second';
};

test.each([
  [1, rect(0, 0, 720, 540), bottom, 'first'],
  [2, rect(1, 0, 719, 500), rect(0, 574, 720, 500), 'first'],
  [3, rect(0.4, 0, 719.6, 540), bottom, 'first'],
  [4, rect(0.6, 0, 719.4, 540), bottom, 'first'],
  // 71pt narrower is 9.86% of the wider width: still one width.
  [5, rect(71, 0, 649, 540), bottom, 'first'],
  // Exactly 10% narrower compares area alone.
  [6, rect(72, 0, 648, 540), bottom, 'second'],
  // #3346: an 80×540 occlusion keeps the bottom pane.
  [7, rect(80, 0, 640, 540), bottom, 'second'],
  // 8% narrower and 40pt shorter: under a row, so the top pane stays.
  [8, rect(0, 0, 662.4, 540), rect(0, 574, 720, 580), 'first'],
  // Exactly a row taller and exactly 10% larger counts as clearly larger.
  [9, rect(0, 0, 720, 396), rect(0, 474, 720, 440), 'second'],
  [10, rect(0, 0, 720, 300), rect(0, 334, 720, 343.5), 'first'],
  // 47pt status bar and 34pt home inset.
  [11, rect(0, 47, 720, 493), rect(0, 574, 720, 506), 'first'],
  [12, rect(0, 0, 720, 60), rect(0, 94, 720, 1020), 'second'],
  // A vertical hinge keeps the half-point width rule: wider, then left.
  [13, rect(0, 0, 540, 720), rect(574, 0, 570, 720), 'second'],
  [14, rect(0, 0, 540, 720), rect(574, 0, 540, 720), 'first'],
] as const)('case %i keeps the expected pane', (_, top, other, expected) => {
  expect(pick(top, other)).toBe(expected);
});

test.each([
  [552, 'first'],
  [556, 'second'],
] as const)('area threshold with a lower pane of %ipt', (height, expected) => {
  // Both are over a row taller; the area gaps are 9.42% and 10.07%
  // of the larger pane, respectively.
  expect(pick(rect(0, 0, 720, 500), rect(0, 534, 720, height))).toBe(expected);
});

test.each([
  [540, 'first'],
  [539.5, 'first'],
  [539.49, 'second'],
] as const)('stacking tolerance with a lower pane at y=%f', (y, expected) => {
  // The lower pane is 1pt wider, enough to win if the panes are not stacked.
  expect(pick(rect(0, 0, 719, 540), rect(0, y, 720, 540))).toBe(expected);
});

const divided = (occlusion: Rect, topInset = 0) =>
  createNavigationGeometrySnapshot({
    windowBounds: rect(0, 0, 720, 1114),
    safeAreaInsets: { top: topInset, left: 0, bottom: 0, right: 0 },
    reservedRegionsSupported: true,
    hasHinge: true,
    reservedRegions: [
      {
        id: 'hinge',
        kind: 'division',
        isActive: true,
        frame: rect(0, 540, 720, 34),
        margins: { top: 0, left: 0, bottom: 0, right: 0 },
      },
      {
        id: 'camera',
        kind: 'occlusion',
        isActive: true,
        frame: occlusion,
        margins: { top: 0, left: 0, bottom: 0, right: 0 },
      },
    ],
  });
const chosen = (occlusion: Rect, topInset?: number) => {
  const { usableRegions } = divided(occlusion, topInset)!;
  const pane = singlePaneRegion(usableRegions);
  expect(singlePaneRegion(usableRegions.slice().reverse())).toBe(pane);
  return pane;
};

test('case 15: a 37×58 cutout atop the top pane loses more than a row', () => {
  expect(chosen(rect(341.5, 0, 37, 58))).toEqual(bottom);
});

test('case 16: a cutout mid top pane splits it, so the bottom pane wins', () => {
  expect(chosen(rect(341.5, 241, 37, 58))).toEqual(bottom);
});

test('case 17: a 37×40 cutout keeps the piece below it in the top pane', () => {
  expect(chosen(rect(341.5, 0, 37, 40))).toEqual(rect(0, 40, 720, 500));
});

test('case 18: a cutout inside the status bar leaves the top pane whole', () => {
  expect(chosen(rect(341.5, 0, 37, 40), 47)).toEqual(rect(0, 47, 720, 493));
});
