import { fireEvent, render, screen } from '@testing-library/react-native';
import { DietDayClassificationSlot } from '../DietDayClassificationSlot';
import type { DietRouteActions } from '../dietRouteActions';

jest.mock('../DayClassification', () => {
  const { View } = jest.requireActual('react-native');
  return {
    DayClassification: () => <View testID="synthetic-classification-action" />,
  };
});

test('reserves the measured row on cover without leaving its protected action mounted', async () => {
  const actions = {} as DietRouteActions;
  const slot = (active: boolean, day = '2038-12-16') => (
    <DietDayClassificationSlot
      actions={actions}
      active={active}
      day={day}
      disabled={false}
      key={day}
      measureCurrent={() => active}
    />
  );
  const view = await render(slot(true));
  const row = screen.getByTestId('diet-day-classification-slot');
  await fireEvent(row, 'layout', { nativeEvent: { layout: { height: 52 } } });
  expect(screen.getByTestId('synthetic-classification-action')).toBeVisible();
  await view.rerender(slot(false));
  const placeholder = screen.getByTestId(
    'diet-day-classification-placeholder',
    {
      includeHiddenElements: true,
    },
  );
  expect(placeholder).toHaveStyle({ height: 52 });
  expect(placeholder.props.pointerEvents).toBe('none');
  expect(placeholder.props.accessibilityElementsHidden).toBe(true);
  expect(screen.queryByTestId('synthetic-classification-action')).toBeNull();
  await view.rerender(slot(true));
  expect(screen.getAllByTestId('synthetic-classification-action')).toHaveLength(
    1,
  );
  await view.rerender(slot(false, '2038-12-17'));
  expect(
    screen.queryByTestId('diet-day-classification-placeholder', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
});
