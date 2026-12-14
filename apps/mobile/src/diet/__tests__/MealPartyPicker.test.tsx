import { MEAL_LIMITS, newMealFromPhotos } from '@orot/domain';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { MealPartyPicker } from '../MealPartyPicker';
import { MealSlotPartySection } from '../MealSlotPartySection';
import { partyLabel } from '../dietFormat';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const wheel = () => screen.findByTestId('diet-meal-party-picker');
const confirmation = async (index: number) =>
  fireEvent(await wheel(), 'confirmSelection', { nativeEvent: { index } });

test.each([null, 1, MEAL_LIMITS.partySizeMaximum])(
  'accepts the current UIKit wheel selection %s only after explicit confirmation',
  async value => {
    const onConfirm = jest.fn();
    await render(
      <MealPartyPicker party={5} onCancel={jest.fn()} onConfirm={onConfirm} />,
    );
    const picker = await wheel();
    expect(picker.props.initialIndex).toBe(5);
    expect(picker.props.labels).toHaveLength(MEAL_LIMITS.partySizeMaximum + 1);
    expect(picker.props.labels[0]).toBe(t('diet.party.unset'));
    expect(picker.props.labels[1]).toBe(partyLabel(1));
    expect(picker.props.labels[MEAL_LIMITS.partySizeMaximum]).toBe(
      partyLabel(MEAL_LIMITS.partySizeMaximum),
    );
    expect(picker.props.confirmationRequested).toBe(false);
    await confirmation(value ?? 0);
    expect(onConfirm).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('diet-meal-party-confirm'));
    expect((await wheel()).props.confirmationRequested).toBe(true);
    await confirmation(-1);
    await confirmation(MEAL_LIMITS.partySizeMaximum + 1);
    expect(onConfirm).not.toHaveBeenCalled();
    await confirmation(value ?? 0);
    await confirmation(value ?? 0);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(value);
  },
);

test('cancelling an outstanding confirmation never saves', async () => {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();
  await render(<MealPartyPicker party={null} {...{ onCancel, onConfirm }} />);
  expect((await wheel()).props.initialIndex).toBe(0);
  await fireEvent.press(screen.getByTestId('diet-meal-party-confirm'));
  await fireEvent.press(screen.getByTestId('diet-meal-details-cancel'));
  await confirmation(2);
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
});

test('four saves directly and only the custom pill opens an owner-bound wheel', async () => {
  const now = '2026-12-13T00:00:00.000Z';
  const meal = newMealFromPhotos(
    'synthetic-a',
    [
      {
        capturedAt: now,
        utcOffsetMinutes: 540,
        timeSource: 'exif',
      },
    ],
    now,
  );
  const next = { ...meal, id: 'synthetic-b' };
  const onSave = jest.fn(async () => true);
  const open = async () => {
    await fireEvent.press(screen.getByTestId('diet-meal-party-custom'));
    await fireEvent.press(await screen.findByTestId('diet-meal-party-confirm'));
  };
  const view = await render(
    <MealSlotPartySection meal={meal} disabled={false} onSave={onSave} />,
  );
  await fireEvent.press(screen.getByTestId('diet-meal-party-4'));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'synthetic-a', partySize: 4 }),
  );
  expect(screen.queryByTestId('diet-meal-party-picker')).toBeNull();
  onSave.mockClear();

  await open();
  const late = (await wheel()).props.onConfirmSelection;
  await view.rerender(
    <MealSlotPartySection meal={next} disabled={false} onSave={onSave} />,
  );
  await act(async () => late({ nativeEvent: { index: 20 } }));
  expect(onSave).not.toHaveBeenCalled();

  await open();
  await confirmation(5);
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'synthetic-b', partySize: 5 }),
  );
});
