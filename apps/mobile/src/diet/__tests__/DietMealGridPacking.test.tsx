import { useEffect } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { DietMealGrid } from '../DietMealGrid';

const exerciseTransitions = installDisplayTransitions();
const native =
  jest.requireActual<typeof import('react-native')>('react-native');
let windowSize: jest.SpiedFunction<typeof native.useWindowDimensions>;
const dimensions = (fontScale: number) => ({
  width: 1000,
  height: 700,
  scale: 3,
  fontScale,
});
const mounted = jest.fn();
const unmounted = jest.fn();

beforeEach(() => {
  mounted.mockClear();
  unmounted.mockClear();
  windowSize = jest
    .spyOn(native, 'useWindowDimensions')
    .mockReturnValue(dimensions(1));
});
afterEach(() => windowSize.mockRestore());

function Card({ id }: { id: string }) {
  useEffect(() => {
    mounted(id);
    return () => {
      unmounted(id);
    };
  }, [id]);
  return <Text testID="card">{id}</Text>;
}

const meals = ['breakfast', 'lunch', 'snack', 'dinner'];
const grid = (ids: readonly string[]) => (
  <NavigationGeometryProvider>
    <DietMealGrid>
      {ids.map(id => (
        <Card key={id} id={id} />
      ))}
    </DietMealGrid>
  </NavigationGeometryProvider>
);
const cells = () => screen.getAllByTestId('diet-meal-grid-cell');
const place = (index: number) =>
  StyleSheet.flatten(cells()[index]!.props.style);
const places = () =>
  cells().map((_, index) => {
    const { start, top, width } = place(index);
    return [start, top, width];
  });
const gridStyle = () =>
  StyleSheet.flatten(screen.getByTestId('diet-meals-grid').props.style);
const order = () =>
  screen.getAllByTestId('card').map(card => card.props.children);
const resize = (width: number) =>
  fireEvent(screen.getByTestId('diet-meals'), 'layout', {
    nativeEvent: { layout: { width } },
  });
const measure = (index: number, width: number, height: number) =>
  fireEvent(cells()[index]!, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height } },
  });
async function measureAll(width: number, heights: readonly number[]) {
  for (const [index, height] of heights.entries())
    await measure(index, width, height);
}

test('packs mixed-height cards upward without a gap below the shorter card', async () => {
  await render(grid(meals));
  await resize(800);
  // The wrapping layout stays until the last height is known. It must not
  // stretch a cell, or the cell would report the height of its whole row.
  await measureAll(392, [500, 200, 150]);
  expect(place(2).position).toBeUndefined();
  expect(gridStyle().alignItems).toBe('flex-start');
  await measure(3, 392, 400);

  expect(places()).toEqual([
    [0, 0, 392],
    [408, 0, 392],
    [408, 216, 392],
    [408, 382, 392],
  ]);
  expect(gridStyle()).toMatchObject({ width: 800, height: 782 });
  for (const index of meals.keys()) {
    // Logical start follows the reading direction, and height stays natural.
    expect(place(index).left).toBeUndefined();
    expect(place(index).right).toBeUndefined();
    expect(place(index).height).toBeUndefined();
  }
  expect(order()).toEqual(meals);
});

test('keeps one slot width for a single card and an odd last card', async () => {
  const view = await render(grid(meals.slice(0, 3)));
  await resize(800);
  await measureAll(392, [200, 500, 300]);
  expect(places()).toEqual([
    [0, 0, 392],
    [408, 0, 392],
    [0, 216, 392],
  ]);
  expect(gridStyle().height).toBe(516);

  await view.rerender(grid(meals.slice(0, 1)));
  expect(places()).toEqual([[0, 0, 392]]);
  expect(gridStyle()).toMatchObject({ width: 800, height: 200 });
});

test('repacks when a card grows later, without remounting or reordering cards', async () => {
  await render(grid(meals));
  await resize(800);
  await measureAll(392, [500, 200, 150, 100]);
  expect(places()[2]).toEqual([408, 216, 392]);

  await measure(1, 392, 600);
  expect(places()).toEqual([
    [0, 0, 392],
    [408, 0, 392],
    [0, 516, 392],
    [408, 616, 392],
  ]);
  expect(gridStyle().height).toBe(716);
  expect(order()).toEqual(meals);
  expect(mounted.mock.calls.flat()).toEqual(meals);
  expect(unmounted).not.toHaveBeenCalled();
});

test('uses the plain flow in one column and measures again after a width change', async () => {
  await render(grid(meals));
  await resize(800);
  await measureAll(392, [500, 200, 150, 100]);

  await resize(320);
  await measureAll(320, [450, 180, 140, 90]);
  for (const index of meals.keys()) {
    expect(place(index)).toMatchObject({ width: 320 });
    expect(place(index).position).toBeUndefined();
    expect(place(index).top).toBeUndefined();
  }
  expect(gridStyle().height).toBeUndefined();

  // Heights from the narrow layout, or the earlier wide one, are not reused.
  await resize(800);
  expect(place(2).position).toBeUndefined();
  await measureAll(392, [300, 200, 150, 100]);
  expect(places()[2]).toEqual([408, 216, 392]);
  expect(places()[3]).toEqual([0, 316, 392]);
  expect(order()).toEqual(meals);
  expect(mounted.mock.calls.flat()).toEqual(meals);
  expect(unmounted).not.toHaveBeenCalled();
});

test('returns to the plain flow when large text needs one column', async () => {
  const view = await render(grid(meals));
  await resize(800);
  await measureAll(392, [500, 200, 150, 100]);
  windowSize.mockReturnValue(dimensions(3.12));
  await view.rerender(grid(meals));
  expect(places()).toEqual(meals.map(() => [undefined, undefined, 440]));
  expect(gridStyle().height).toBeUndefined();
  expect(unmounted).not.toHaveBeenCalled();
});

test('keeps every card in place through app switching, locking and return', async () => {
  await render(grid(meals));
  await resize(800);
  await measureAll(392, [500, 200, 150, 100]);
  const settled = places();
  await exerciseTransitions(() => {
    expect(places()).toEqual(settled);
    expect(gridStyle().height).toBe(500);
    expect(order()).toEqual(meals);
  });
  // Native may repeat an unchanged layout after return.
  await measureAll(392, [500, 200, 150, 100]);
  expect(places()).toEqual(settled);
  expect(unmounted).not.toHaveBeenCalled();
});
