import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));
jest.mock('../../layout/acceptedGestureFeedback', () => ({
  acceptedGestureFeedback: jest.fn(),
}));

const card = (id: string) => screen.getByTestId('diet-meal-card-' + id);
function touch(identifier: number) {
  return {
    nativeEvent: {
      identifier,
      pageX: 50,
      pageY: 50,
      locationX: 10,
      locationY: 10,
    },
    currentTarget: { measure: jest.fn() },
    persist: jest.fn(),
  };
}
async function mount() {
  const fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const saved = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
  const missing = await saveExportMeal(
    fixture,
    '2026-12-07T04:00:00.000Z',
    1,
    [0],
  );
  const view = await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await waitFor(() =>
    expect(card(saved.mealId).props.accessibilityActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'selectForExport' }),
      ]),
    ),
  );
  return { fixture, id: saved.mealId, missing: missing.mealId, view };
}

test('selection survives the native responder release of its originating long press, but not a new tap', async () => {
  const { fixture, id, missing, view } = await mount();
  try {
    jest.useFakeTimers();
    const event = touch(0);
    await fireEvent(card(id), 'touchStart', event);
    await fireEvent(card(id), 'responderGrant', event);
    await act(() => jest.advanceTimersByTime(501));
    expect(card(id)).toBeSelected();
    expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
      '식사 1개, 사진 2장 내보내기',
    );

    // Use the real RN Pressability responder after React has already replaced its config.
    await fireEvent(card(id), 'responderRelease', touch(0));
    expect(card(id)).toBeSelected();
    expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
      '식사 1개, 사진 2장 내보내기',
    );

    // The native touch identifier can be reused immediately by a different tap.
    await fireEvent(card(id), 'touchStart', touch(0));
    await fireEvent(card(id), 'responderGrant', touch(0));
    await fireEvent(card(id), 'responderRelease', touch(0));
    expect(card(id)).not.toBeSelected();
    expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
      '식사 0개, 사진 0장 내보내기',
    );

    await fireEvent.press(card(missing));
    expect(card(missing)).not.toBeSelected();
    expect(fixture.actions.push).not.toHaveBeenCalled();
    expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
    await view.unmount();
    fixture.close();
  }
});

test('a selected card keeps its title/footer flow independent of its decorative selection checkbox', async () => {
  const { fixture, id, view } = await mount();
  try {
    const title = () => screen.getByTestId('diet-home-title-row');
    const beforeHeader = StyleSheet.flatten(title().props.style);
    const beforeCard = StyleSheet.flatten(card(id).props.style);
    await fireEvent(card(id), 'accessibilityAction', {
      nativeEvent: { actionName: 'selectForExport' },
    });
    expect(card(id)).toBeSelected();
    expect(StyleSheet.flatten(title().props.style)).toEqual(beforeHeader);
    expect(StyleSheet.flatten(card(id).props.style)).toEqual(beforeCard);
    const checkbox = within(card(id)).getByTestId('diet-meal-card-check');
    expect(StyleSheet.flatten(checkbox.parent!.props.style)).toMatchObject({
      position: 'absolute',
    });
    expect(StyleSheet.flatten(checkbox.props.style)).not.toMatchObject({
      height: 44,
      width: 44,
    });
    expect(card(id)).toHaveProp('accessibilityRole', 'button');
    expect(checkbox.parent).toHaveProp('pointerEvents', 'none');
    const outline = within(card(id)).getByTestId(
      'diet-meal-card-selected-outline',
    );
    expect(StyleSheet.flatten(outline.props.style)).toMatchObject({
      position: 'absolute',
      borderWidth: 2,
    });
    expect(outline).toHaveProp('pointerEvents', 'none');
    expect(within(card(id)).queryByRole('checkbox')).toBeNull();
    expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('diet-export-cancel'));
    expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
    await fireEvent.press(card(id));
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');
  } finally {
    await view.unmount();
    fixture.close();
  }
});
