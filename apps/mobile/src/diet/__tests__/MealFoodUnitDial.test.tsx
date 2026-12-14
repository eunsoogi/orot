import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS } from 'react-native';
import { MealFoodUnitDial } from '../MealFoodUnitDial';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

const options = [
  { label: '인분', value: 'portion' },
  { label: 'mL', value: 'ml' },
] as const;

afterEach(() => {
  jest.restoreAllMocks();
});

function mockMenu() {
  return jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => {});
}

test('press opens exact choices without changing the controlled unit until selection', async () => {
  const show = mockMenu();
  const onChange = jest.fn();
  const view = await render(
    <MealFoodUnitDial options={options} value="portion" onChange={onChange} />,
  );
  const suffix = screen.getByRole('button');
  expect(suffix).toHaveProp('accessibilityValue', { text: '인분' });
  await fireEvent.press(suffix);
  expect(show.mock.calls[0]?.[0]).toMatchObject({
    options: ['인분 (선택됨)', 'mL', '취소'],
    cancelButtonIndex: 2,
  });
  expect(onChange).not.toHaveBeenCalled();
  const settle = show.mock.calls[0]![1];
  await act(async () => settle(1));
  await act(async () => settle(1));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith('ml');
  await view.rerender(
    <MealFoodUnitDial options={options} value="ml" onChange={onChange} />,
  );
  expect(screen.getByRole('button')).toHaveProp('accessibilityValue', {
    text: 'mL',
  });
});

test.each([0, 2, 10])(
  'no unit change for current, cancelled, or invalid choice %i',
  async index => {
    const show = mockMenu();
    const onChange = jest.fn();
    await render(
      <MealFoodUnitDial
        options={options}
        value="portion"
        onChange={onChange}
      />,
    );
    await fireEvent.press(screen.getByRole('button'));
    await act(async () => show.mock.calls[0]![1](index));
    expect(onChange).not.toHaveBeenCalled();
  },
);

test('a returned menu choice cannot alter a disabled or replaced editor', async () => {
  const show = mockMenu();
  const onChange = jest.fn();
  const view = await render(
    <MealFoodUnitDial options={options} value="portion" onChange={onChange} />,
  );
  await fireEvent.press(screen.getByRole('button'));
  await view.rerender(
    <MealFoodUnitDial
      options={options}
      value="portion"
      disabled
      onChange={onChange}
    />,
  );
  await act(async () => show.mock.calls[0]![1](1));
  expect(onChange).not.toHaveBeenCalled();
});

test('a serving-only food cannot open a select box', async () => {
  const show = mockMenu();
  const onChange = jest.fn();
  await render(
    <MealFoodUnitDial
      options={[options[0]]}
      value="portion"
      onChange={onChange}
    />,
  );
  const suffix = screen.getByRole('button');
  expect(suffix).toBeDisabled();
  expect(screen.getByText('인분')).toBeTruthy();
  await fireEvent.press(suffix);
  expect(show).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});
