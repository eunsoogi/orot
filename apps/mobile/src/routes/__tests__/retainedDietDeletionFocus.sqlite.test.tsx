import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('a deletion that settles after leaving Diet does not focus on return or announce again', async () => {
  const f = await createHarness();
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    .mockImplementation(() => {});
  try {
    const mealId = `meal-${f.photo.id}`;
    const cardId = `diet-meal-card-${mealId}`;
    const view = await render(f.root('diet'));
    await screen.findByTestId(cardId);
    focus.mockClear();
    announce.mockClear();
    await view.rerender(f.root('settings'));
    await f.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
    await act(async () =>
      f.session.changed({
        deletionNotice: {
          date: f.session.getState().date,
          selectionEnded: false,
        },
      }),
    );
    await view.rerender(f.root('diet'));
    await waitFor(() => expect(screen.queryByTestId(cardId)).toBeNull());
    expect(await f.repository.readMeal(mealId)).toBeNull();
    expect(focus).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    focus.mockRestore();
    announce.mockRestore();
    f.close();
  }
});
