import { retainMeasuredBounds } from '../adaptiveColumnsPresentation';

const previous = { x: 10, width: 100 };

it('creates the first bounds and reuses only sub-half-point changes in both axes', () => {
  expect(retainMeasuredBounds(null, 10, 100)).toEqual(previous);
  expect(retainMeasuredBounds(previous, 10, 100)).toBe(previous);
  expect(retainMeasuredBounds(previous, 9.51, 100.49)).toBe(previous);
});

it.each([
  [9.5, 100],
  [10.5, 100],
  [10, 99.5],
  [10, 100.5],
  [11, 100.1],
])(
  'creates new bounds when either axis meets or exceeds the threshold (%s, %s)',
  (x, width) => {
    const next = retainMeasuredBounds(previous, x, width);
    expect(next).not.toBe(previous);
    expect(next).toEqual({ x, width });
  },
);
