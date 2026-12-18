import { createRouteDragScroll } from '../createRouteDragScroll';
import type { RouteScrollViewport } from '../navigationRouteScrollViewport';

test('edge scrolling uses native offset, bounds, and only the still-owned viewport', () => {
  let current = true;
  let offset = 0;
  const content = {
    measure: jest.fn((callback: (...values: number[]) => void) =>
      callback(0, 0, 300, 571),
    ),
  };
  const read = () =>
    ({
      content,
      offset,
      x: 0,
      y: 10,
      width: 300,
      height: 300,
    }) as unknown as RouteScrollViewport;
  const scroll = jest.fn();
  const edge = createRouteDragScroll(() => current, read, scroll);
  edge(311);
  edge(155);
  expect(scroll).not.toHaveBeenCalled();
  edge(309);
  edge(309);
  expect(scroll.mock.calls).toEqual([[14]]);
  offset = 270;
  edge(309);
  expect(scroll.mock.calls).toEqual([[14], [271]]);
  offset = 271;
  edge(309);
  expect(scroll).toHaveBeenCalledTimes(2);
  edge(11);
  expect(scroll).toHaveBeenLastCalledWith(257);
  offset = 257;
  current = false;
  edge(11);
  expect(scroll).toHaveBeenCalledTimes(3);
});

test('late native measurement cannot move a retired route', () => {
  let current = true;
  let finish: ((...values: number[]) => void) | undefined;
  const content = {
    measure(callback: (...values: number[]) => void) {
      finish = callback;
    },
  };
  const read = () =>
    ({
      content,
      offset: 0,
      x: 0,
      y: 10,
      width: 300,
      height: 300,
    }) as unknown as RouteScrollViewport;
  const scroll = jest.fn();
  createRouteDragScroll(() => current, read, scroll)(309);
  current = false;
  finish?.(0, 0, 300, 600);
  expect(scroll).not.toHaveBeenCalled();
});
