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
