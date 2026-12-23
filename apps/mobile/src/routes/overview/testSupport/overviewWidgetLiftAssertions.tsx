import { act, fireEvent, screen } from '@testing-library/react-native';
import { Pressable, StyleSheet, Text } from 'react-native';
import { dragSurface, tile, pointer } from './overviewWidgetGestureFixture';
import { useChartPointerPressAllowed } from '../../../ui/charts/chartPointerPressAllowed';

export function ChartPressSample({
  choice,
  onPress,
}: {
  choice: string;
  onPress: () => void;
}) {
  const allow = useChartPointerPressAllowed();
  return (
    <Pressable
      testID={`chart-${choice}`}
      onPress={() => {
        if (allow()) onPress();
      }}
    >
      <Text>Plot</Text>
    </Pressable>
  );
}

export async function expectContinuousLift(tap: jest.Mock) {
  const marker = () => screen.getByTestId('overview-widget-insertion-slot');
  const stationarySlot = StyleSheet.flatten(marker().props.style);
  expect(marker().props.pointerEvents).toBe('none');
  expect(
    screen.getByTestId('overview-widget-insertion-material').props
      .pointerEvents,
  ).toBe('none');
  expect(StyleSheet.flatten(tile().props.style).zIndex).toBeGreaterThan(0);
  expect(screen.getAllByTestId('chart-sleep')).toHaveLength(1);
  await fireEvent.press(screen.getByTestId('chart-sleep'));
  expect(tap).toHaveBeenCalledTimes(1);
  for (const delta of [2, 6]) {
    await act(async () =>
      dragSurface().change(pointer(160 + delta, 50 + delta)),
    );
    expect(StyleSheet.flatten(tile().props.style).transform).toEqual([
      { translateX: delta },
      { translateY: delta },
    ]);
    expect(StyleSheet.flatten(marker().props.style)).toEqual(stationarySlot);
  }
}
