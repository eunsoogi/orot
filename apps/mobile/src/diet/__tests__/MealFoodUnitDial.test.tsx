import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ViewProps } from 'react-native';
import { MealFoodUnitDial } from '../MealFoodUnitDial';

let mockUseNative = true;
jest.mock('../NativeDietWheel', () => ({
  get NativeDietWheel() {
    if (!mockUseNative) return null;
    return MockWheel;
  },
}));
function MockWheel(props: ViewProps) {
  const { View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return <View {...props} />;
}
jest.mock('../../layout/AppSymbol', () => ({
  AppSymbol: ({ name }: { name: string }) => {
    const { View } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return <View testID={name} />;
  },
}));

const options = [
  { label: '인분', value: 'portion' },
  { label: 'mL', value: 'ml' },
] as const;
afterEach(() => {
  mockUseNative = true;
});

test('native wheel is already in the suffix and emits only current bounded changes', async () => {
  const onChange = jest.fn();
  const view = await render(
    <MealFoodUnitDial options={options} value="ml" onChange={onChange} />,
  );
  const wheel = screen.getByTestId('diet-food-unit-wheel', {
    includeHiddenElements: true,
  });
  expect(screen.getByText('mL', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByRole('adjustable')).toHaveProp('accessibilityValue', {
    text: 'mL',
  });
  const overlay = screen.getByTestId('diet-food-unit-selected-label', {
    includeHiddenElements: true,
  });
  expect(overlay).toHaveProp('pointerEvents', 'none');
  expect(overlay.parent).toBe(wheel.parent);
  expect(overlay).toContainElement(
    screen.getByTestId('chevron.up.chevron.down', {
      includeHiddenElements: true,
    }),
  );
  expect(wheel).toHaveProp('inlineDisplay', true);
  expect(wheel.props.labels).toEqual(['인분', 'mL']);
  expect(wheel.props.initialIndex).toBe(1);
  expect(screen.queryByTestId('diet-food-unit-close')).toBeNull();
  const delayed = wheel.props.onChangeSelection;
  await fireEvent(wheel, 'changeSelection', { nativeEvent: { index: 2 } });
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent(wheel, 'changeSelection', { nativeEvent: { index: 0 } });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith('portion');
  await view.rerender(
    <MealFoodUnitDial
      options={options}
      value="portion"
      disabled
      onChange={onChange}
    />,
  );
  await act(async () => delayed({ nativeEvent: { index: 0 } }));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByTestId('diet-food-unit-wheel', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
});

test('non-iOS fallback retains direct accessible adjustment without a popup', async () => {
  mockUseNative = false;
  const onChange = jest.fn();
  await render(
    <MealFoodUnitDial options={options} value="portion" onChange={onChange} />,
  );
  const suffix = screen.getByRole('adjustable');
  expect(suffix).toHaveProp('accessibilityValue', { text: '인분' });
  await fireEvent(suffix, 'accessibilityAction', {
    nativeEvent: { actionName: 'decrement' },
  });
  await fireEvent(suffix, 'accessibilityAction', {
    nativeEvent: { actionName: 'increment' },
  });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith('ml');
  expect(
    screen.queryByTestId('diet-food-unit-wheel', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
});

test('native suffix follows the controlled value and exposes one adjustable action', async () => {
  const onChange = jest.fn();
  const view = await render(
    <MealFoodUnitDial options={options} value="ml" onChange={onChange} />,
  );
  const suffix = screen.getByRole('adjustable');
  await fireEvent(suffix, 'accessibilityAction', {
    nativeEvent: { actionName: 'decrement' },
  });
  expect(onChange).toHaveBeenCalledWith('portion');
  await view.rerender(
    <MealFoodUnitDial options={options} value="portion" onChange={onChange} />,
  );
  expect(screen.getAllByRole('adjustable')).toHaveLength(1);
  expect(
    screen.getByText('인분', { includeHiddenElements: true }),
  ).toBeTruthy();
  expect(screen.queryByText('mL', { includeHiddenElements: true })).toBeNull();
});

test('a serving-only food renders no active wheel or alternate-unit cue', async () => {
  const onChange = jest.fn();
  await render(
    <MealFoodUnitDial
      options={[options[0]]}
      value="portion"
      onChange={onChange}
    />,
  );
  const suffix = screen.getByRole('adjustable');
  expect(suffix).toHaveProp('accessibilityState', { disabled: true });
  expect(screen.getByText('인분')).toBeTruthy();
  expect(
    screen.queryByTestId('chevron.up.chevron.down', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(
    screen.queryByTestId('diet-food-unit-wheel', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  await fireEvent.press(suffix);
  expect(onChange).not.toHaveBeenCalled();
});
