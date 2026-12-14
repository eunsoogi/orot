import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { recoverMealMenuRecognitionOnce } from '../mealMenuRecognitionStore';
import { mealPhotoNative } from '../mealPhotoNative';
import { mealPhotoStampRequest } from '../mealPhotoStamps';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../mealMenuRecognitionStore', () => ({
  ...jest.requireActual('../mealMenuRecognitionStore'),
  recoverMealMenuRecognitionOnce: jest.fn(async () => {}),
}));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const measurableView = View as unknown as {
  prototype: {
    measureInWindow(
      callback: (x: number, y: number, width: number, height: number) => void,
    ): void;
  };
};

test('saved stamped photos do not wait for unrelated recognition recovery', async () => {
  const fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const { mealId: id } = await saveExportMeal(
    fixture,
    '2026-12-07T03:34:10.000Z',
    2,
  );
  const stored = (await fixture.repository.readMeal(id))!;
  const photo = stored.photos[0]!;
  const stamped = `file:///s/${photo.id}.capture-v2.jpg`;
  const measure = jest
    .spyOn(measurableView.prototype, 'measureInWindow')
    .mockImplementation(callback => callback(20, 100, 300, 225));
  jest.mocked(fixture.native.ensureStampedPhotos).mockResolvedValueOnce({
    [photo.id]: { status: 'ready', stamped },
  });
  let complete!: () => void;
  const recognition = new Promise<void>(resolve => {
    complete = resolve;
  });
  jest.mocked(recoverMealMenuRecognitionOnce).mockReturnValueOnce(recognition);
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  const view = await render(
    <DietProviders repository={repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  try {
    const card = await screen.findByTestId(`diet-meal-card-${id}`);
    await waitFor(() =>
      expect(recoverMealMenuRecognitionOnce).toHaveBeenCalled(),
    );
    expect(fixture.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(fixture.native.photoFiles).toHaveBeenCalledTimes(1),
    );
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
    await waitFor(() =>
      expect(JSON.stringify(view.toJSON())).toContain(stamped),
    );
    expect(fixture.native.ensureStampedPhotos).toHaveBeenCalledWith([
      mealPhotoStampRequest(photo, stored.meal),
    ]);
    expect(JSON.stringify(view.toJSON())).not.toMatch(/file:\/\/\/[td]\//u);
    expect(card).toBeDisabled();
    expect(screen.getByTestId('diet-export-select')).toBeDisabled();
    await fireEvent.press(card);
    expect(fixture.actions.push).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('diet-add'));
    expect(fixture.native.pickPhotos).not.toHaveBeenCalled();
    await act(async () => complete());
    await waitFor(() =>
      expect(fixture.native.pickPhotos).toHaveBeenCalledTimes(1),
    );
    expect(card).toBeEnabled();
  } finally {
    complete();
    await view.unmount();
    measure.mockRestore();
    fixture.close();
  }
});
