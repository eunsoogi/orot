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

test('does not reuse stale wide heights after a compact report changes', async () => {
  const tree = (updated: boolean) => (
    <OverviewMetricTiles
      choices={choices}
      renderTile={choice => (
        <Text>
          {updated && choice === 'possibilities' ? 'Expanded report' : choice}
        </Text>
      )}
    />
  );
  const view = await render(tree(false));
  await measure(grid(), 654, 600);
  for (const [i, height] of [420, 100, 140, 90].entries())
    await measure(tile(choices[i]!), 320, height);
  expect(place('sleep')).toMatchObject({ start: 334, top: 116 });

  await measure(grid(), 360, 600);
  await view.rerender(tree(true));
  await measure(tile('possibilities'), 360, 450);
  expect(place('sleep').position).toBeUndefined();
  await measure(grid(), 654, 600);
  // New columns are known, but the previous 100pt measurement is not evidence
  // about the report that changed in compact mode.
  expect(place('sleep').position).toBeUndefined();
  expect(StyleSheet.flatten(grid().props.style).height).toBeUndefined();

  for (const [i, height] of [420, 450, 140, 90].entries())
    await measure(tile(choices[i]!), 320, height);
  expect(place('sleep')).toMatchObject({ start: 0, top: 436 });
});

test('same-width text reflow keeps logical inline placement and mounted selection order', async () => {
  const dimensions = jest.mocked(require('react-native').useWindowDimensions);
  const measureText = (fontScale: number) =>
    dimensions.mockReturnValue({
      width: 900,
      height: 800,
      scale: 3,
      fontScale,
    });
  const unmount = jest.fn();
  function Card({ choice, expanded }: { choice: string; expanded: boolean }) {
    useEffect(() => () => unmount(choice), [choice]);
    return (
      <Text accessibilityRole="heading">
        {choice}
        {expanded ? ' expanded' : ''}
      </Text>
    );
  }
  const tree = (expanded: boolean) => (
    <OverviewMetricTiles
      choices={choices}
      renderTile={choice => <Card choice={choice} expanded={expanded} />}
    />
  );
  measureText(1);
  const view = await render(tree(false));
  await measure(grid(), 900, 600);
  for (const [i, height] of [420, 100, 140, 90].entries())
    await measure(tile(choices[i]!), 443, height);
  const cards = choices.map(tile);
  expect(place('sleep')).toMatchObject({ start: 457, top: 116 });

  // Font scale changes but both 443pt columns still meet the readable floor.
  measureText(1.25);
  await view.rerender(tree(true));
  // Unchanged boxes need not emit another onLayout.
  await measure(tile('possibilities'), 443, 450);
  expect(place('sleep')).toMatchObject({ start: 0, top: 436 });
  expect(place('steps')).toMatchObject({ start: 457, top: 466 });
  for (const choice of choices) {
    // Yoga maps logical start to the physical side; JS must not pin left/right.
    expect(place(choice).left).toBeUndefined();
    expect(place(choice).right).toBeUndefined();
  }
  expect(
    grid().children.map(child =>
      typeof child === 'string' ? child : child.props.testID,
    ),
  ).toEqual(choices.map(choice => 'overview-metric-tile-' + choice));
  choices.forEach((choice, index) => expect(tile(choice)).toBe(cards[index]));
  expect(unmount).not.toHaveBeenCalled();
});
