import { Alert } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
test('the confirmation names both meals and one undo restores both', async () => {
  const f = await dietScreenFixture();
  try {
    const a = await saveExportMeal(f, '2026-12-07T01:00:00.000Z', 1);
    const b = await saveExportMeal(f, '2026-12-07T04:00:00.000Z', 1);
    await render(
      <DietProviders repository={f.repository} session={f.session}>
        <DietHomeRoute actions={f.actions} />
      </DietProviders>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
    );
    await fireEvent.press(screen.getByTestId('diet-export-select'));
    await fireEvent.press(screen.getByTestId('diet-select-day-toggle'));
    expect(await screen.findByText(/하루 콜라주 1장/)).toBeVisible();
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await fireEvent.press(screen.getByText('선택 삭제'));
    expect(alert.mock.calls[0]![0]).toContain('2개');
    await screen.findByTestId('diet-undo-bar');
    expect(f.hidden.size).toBe(2);
    await fireEvent.press(screen.getByTestId('diet-undo'));
    for (const item of [a, b])
      await screen.findByTestId('diet-meal-card-' + item.mealId);
    expect(f.hidden.size).toBe(0);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});
