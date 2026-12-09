import { singlePaneRegion } from '../singlePaneRegion';

const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
});

test('keeps the widest region of a side-by-side span, then the left one', () => {
  const left = rect(0, 0, 540, 720);
  const right = rect(574, 0, 600, 720);
  expect(singlePaneRegion([left, right])).toBe(right);
  expect(singlePaneRegion([rect(574, 0, 540, 720), left])).toBe(left);
  // The stacked-pane margin does not apply side by side: 30pt wider still wins.
  const wider = rect(574, 0, 570, 720);
  expect(singlePaneRegion([left, wider])).toBe(wider);
});

test('keeps the top pane unless the bottom one is clearly larger', () => {
  // Even halves after a 47pt status bar and a 34pt home inset.
  const top = rect(0, 47, 720, 493);
  expect(singlePaneRegion([rect(0, 574, 720, 506), top])).toBe(top);
  // The routed conversation case: 400pt over 420pt.
  const upper = rect(0, 40, 964, 400);
  expect(singlePaneRegion([rect(0, 480, 964, 420), upper])).toBe(upper);
  // A row taller but under 10% larger, or 10% larger but under a row taller.
  const short = rect(0, 0, 720, 500);
  expect(singlePaneRegion([rect(0, 534, 720, 545), short])).toBe(short);
  const shallow = rect(0, 0, 720, 300);
  expect(singlePaneRegion([rect(0, 334, 720, 340), shallow])).toBe(shallow);
  // Both a row taller and over 10% larger moves to the bottom pane.
  const deep = rect(0, 534, 720, 560);
  expect(singlePaneRegion([short, deep])).toBe(deep);
});

test('weighs height on a horizontal fold, then keeps the top pane', () => {
  const top = rect(0, 0, 720, 60);
  const bottom = rect(0, 94, 720, 1020);
  expect(singlePaneRegion([top, bottom])).toBe(bottom);
  const even = rect(0, 0, 720, 540);
  expect(singlePaneRegion([rect(0, 574, 720, 540), even])).toBe(even);
});

test('treats sizes and edges within half a point as equal', () => {
  const top = rect(0, 0, 720, 540);
  expect(singlePaneRegion([rect(0, 573.7, 720, 540.3), top])).toBe(top);
  const left = rect(0.3, 0, 540, 720);
  expect(singlePaneRegion([rect(574, 0, 540.4, 720), left])).toBe(left);
  expect(singlePaneRegion([])).toBeUndefined();
});
