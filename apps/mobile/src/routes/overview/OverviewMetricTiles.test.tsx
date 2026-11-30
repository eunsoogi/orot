import { useEffect } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import type { OverviewWidgetChoice } from './metricSelection';

beforeEach(() => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
    width: 654,
    height: 800,
    scale: 3,
    fontScale: 1,
  });
});

afterEach(() => jest.restoreAllMocks());

const choices = ['health-summary', 'possibilities', 'sleep', 'steps'] as const;
const grid = () => screen.getByTestId('overview-metric-grid');
const tile = (choice: OverviewWidgetChoice) =>
  screen.getByTestId(`overview-metric-tile-${choice}`);
const place = (choice: OverviewWidgetChoice) =>
  StyleSheet.flatten(tile(choice).props.style);
const measure = (
  target: ReturnType<typeof grid>,
  width: number,
  height: number,
) =>
  fireEvent(target, 'layout', {
    nativeEvent: { layout: { width, height, x: 0, y: 0 } },
  });

test('packs shorter tiles without changing report identity or selection order', async () => {
  const mount = jest.fn();
  const unmount = jest.fn();
  function Content({ choice }: { choice: string }) {
    useEffect(() => {
      mount(choice);
      return () => {
        unmount(choice);
      };
    }, [choice]);
    return <Text>{choice}</Text>;
  }
  await render(
    <OverviewMetricTiles
      choices={choices}
      renderTile={choice => <Content choice={choice} />}
    />,
  );
  await measure(grid(), 654, 600);
  for (const [i, height] of [420, 100, 140, 90].entries())
    await measure(tile(choices[i]!), 320, height);

  expect(place('health-summary')).toMatchObject({ start: 0, top: 0 });
  expect(place('possibilities')).toMatchObject({ start: 334, top: 0 });
  expect(place('sleep')).toMatchObject({ start: 334, top: 116 });
  expect(place('steps')).toMatchObject({ start: 334, top: 272 });
  expect(StyleSheet.flatten(grid().props.style).height).toBe(420);
  expect(place('possibilities').height).toBeUndefined();

  await measure(tile('possibilities'), 320, 450);
  expect(place('sleep')).toMatchObject({ start: 0, top: 436 });
  expect(place('steps')).toMatchObject({ start: 334, top: 466 });
  expect(StyleSheet.flatten(grid().props.style).height).toBe(576);

  await measure(grid(), 360, 600);
  expect(place('sleep')).toMatchObject({ width: 360 });
  expect(place('sleep').position).toBeUndefined();
  expect(StyleSheet.flatten(grid().props.style).height).toBeUndefined();
  expect(mount.mock.calls.map(([choice]) => choice)).toEqual(choices);
  expect(unmount).not.toHaveBeenCalled();
});
