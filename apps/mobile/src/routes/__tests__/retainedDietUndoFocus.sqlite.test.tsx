import type { ComponentProps } from 'react';
import type { DietUndoBar } from '../../diet/DietUndoBar';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { startMealUndo } from '../../diet/dietUndo';
import { createHarness } from '../testSupport/retainedDietRootFixture';

let mockUndoPress = () => {};
jest.mock('../../diet/DietUndoBar', () => {
  const original = jest.requireActual('../../diet/DietUndoBar');
  return {
    ...original,
    DietUndoBar(props: ComponentProps<typeof DietUndoBar>) {
      mockUndoPress = props.onUndo;
      return <original.DietUndoBar {...props} />;
    },
  };
});
jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

async function mountDeletedMeal() {
  const f = await createHarness();
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const mealId = `meal-${f.photo.id}`;
  const cardId = `diet-meal-card-${mealId}`;
  const view = await render(f.root('diet'));
  await screen.findByTestId(cardId);
  await f.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  await act(async () => startMealUndo(f.session, f.repository, mealId));
  await screen.findByTestId('diet-undo');
  await waitFor(() => expect(screen.queryByTestId(cardId)).toBeNull());
  focus.mockClear();
  return { f, focus, mealId, cardId, view };
}

test('same admitted Diet owner focuses the meal after its own successful undo revision', async () => {
  const { f, focus, mealId, cardId, view } = await mountDeletedMeal();
  try {
    const prior = f.session.getState().revision;
    const read = jest.spyOn(f.repository, 'readMeal');
    await fireEvent.press(screen.getByTestId('diet-undo'));
    expect(await screen.findByTestId(cardId)).toBeVisible();
    expect(f.session.getState().revision).toBe(prior + 1);
    expect(read).toHaveBeenCalledWith(mealId);
    await waitFor(() =>
      expect(focus).toHaveBeenCalledWith(
        expect.objectContaining({
          props: expect.objectContaining({ testID: cardId }),
        }),
        'focus',
      ),
    );
    await view.unmount();
  } finally {
    focus.mockRestore();
    f.close();
  }
});

test('covering Diet before an admitted undo settles preserves the restored row without old focus readback', async () => {
  const { f, focus, mealId, cardId, view } = await mountDeletedMeal();
  try {
    const actualUndo = f.repository.undoDelete.bind(f.repository);
    let release = () => {};
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    const undo = jest
      .spyOn(f.repository, 'undoDelete')
      .mockImplementationOnce(async (...args) => {
        await held;
        return actualUndo(...args);
      });
    const read = jest.spyOn(f.repository, 'readMeal');
    const prior = f.session.getState().revision;
    await act(async () => {
      mockUndoPress();
    });
    expect(undo).toHaveBeenCalledWith(mealId);
    await view.rerender(f.root('settings'));
    await act(async () => release());
    await waitFor(() => expect(f.session.getState().revision).toBe(prior + 1));
    expect(read).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    await view.rerender(f.root('diet'));
    expect(await screen.findByTestId(cardId)).toBeVisible();
    expect(focus).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    focus.mockRestore();
    f.close();
  }
});
