import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { mealPhotoNative } from '../mealPhotoNative';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

it('revisits an unchanged day without a second database, file or stamp request', async () => {
  const date = '2026-12-07';
  const fixture = await dietScreenFixture(date);
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const { mealId } = await saveExportMeal(fixture, date + 'T03:34:10.000Z', 1);
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  const read = jest.spyOn(repository, 'loadDay');
  let canMeasure = true;
  const measure = mockMeasureInWindow(callback => {
    if (canMeasure) callback(20, 100, 300, 225);
  });
  const view = await render(
    <DietProviders repository={repository} session={fixture.session}>
      <DietHomeScreen actions={fixture.actions} />
    </DietProviders>,
  );
  try {
    await screen.findByTestId('diet-meal-card-' + mealId);
    const layout = {
      nativeEvent: { layout: { x: 20, y: 100, width: 300, height: 225 } },
    };
    await fireEvent(
      screen.getByTestId('diet-meal-stamp-viewport'),
      'layout',
      layout,
    );
    await fireEvent(
      screen.getByTestId('diet-meal-card-photo-area', {
        includeHiddenElements: true,
      }),
      'layout',
      layout,
    );
    const first = await screen.findByTestId('diet-meal-photo-card-asset', {
      includeHiddenElements: true,
    });
    const request = first.props.request;
    expect(request.decodePolicy).toBe('measured');
    await waitFor(() =>
      expect(fixture.native.photoFiles).toHaveBeenCalledTimes(1),
    );
    canMeasure = false;
    await fireEvent.press(screen.getByTestId('diet-date-previous'));
    await waitFor(() =>
      expect(screen.queryByTestId('diet-meal-card-' + mealId)).toBeNull(),
    );
    await fireEvent.press(screen.getByTestId('diet-date-next'));
    expect(screen.getByTestId('diet-meal-card-' + mealId)).toBeTruthy();
    expect(
      screen.getByTestId('diet-meal-photo-card-asset', {
        includeHiddenElements: true,
      }).props.request,
    ).toEqual({ ...request, decodePolicy: 'cached-only' });
    expect(
      read.mock.calls.filter(([requested]) => requested === date),
    ).toHaveLength(1);
    expect(fixture.native.photoFiles).toHaveBeenCalledTimes(1);
    expect(fixture.native.prepareCardStamps).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    measure.mockRestore();
    fixture.close();
  }
});
