import '../../../test-support/mocks/safeArea';
import '../../diet/testSupport/mockAlbumSelection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import type { MealPhotoImportResult } from '../../diet/mealPhotoNative';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import type { MealMenuRecognitionGate } from '../../diet/mealMenuRecognitionGate';
import { fakeDietMenuAnalysis } from '../../diet/testSupport/dietMenuAnalysisSupport';
import { storedResult } from '../../diet/testSupport/dietTestSupport';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('one saved photo opens its meal after inactivity during the automatic analysis check', async () => {
  const f = await createHarness();
  const check = deferred<MealMenuRecognitionGate>();
  const analysis = fakeDietMenuAnalysis();
  analysis.check.mockReturnValueOnce(check.promise);
  const saved = storedResult('c');
  f.store(saved.id);
  jest.mocked(f.native.pickPhotos).mockResolvedValueOnce([saved]);
  const view = await render(
    <DietMenuAnalysisContext.Provider value={() => analysis}>
      {f.root('diet')}
    </DietMenuAnalysisContext.Provider>,
  );
  try {
    await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
    await fireEvent.press(screen.getByTestId('diet-add'));
    await waitFor(() => expect(analysis.check).toHaveBeenCalledTimes(1));
    await act(async () => f.phase('inactive'));
    await act(async () => check.resolve({ status: 'disabled' }));
    expect(f.actions.push).not.toHaveBeenCalled();
    await act(async () => f.phase('active'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    expect(f.actions.push).toHaveBeenCalledWith('diet-meal');
    expect(f.session.getState().openMealId).toBe(`meal-${saved.id}`);
    expect(f.native.discardPhotos).not.toHaveBeenCalledWith([saved.id]);
  } finally {
    await view.unmount();
    f.close();
  }
});

async function pickTwo() {
  const f = await createHarness();
  const picker = deferred<MealPhotoImportResult[]>();
  jest.mocked(f.native.pickPhotos).mockReturnValueOnce(picker.promise);
  const photos = [storedResult('c'), storedResult('d')];
  const view = await render(f.root('diet'));
  await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() => expect(f.native.pickPhotos).toHaveBeenCalledTimes(1));
  f.store(...photos.map(photo => photo.id));
  return { ...f, picker, photos, view };
}

test.each([0, 60_000])(
  'added photos open the review after %i ms of inactivity',
  async wait => {
    const f = await pickTwo();
    try {
      await act(async () => f.phase('inactive'));
      jest.useFakeTimers();
      await act(async () => f.picker.resolve(f.photos));
      await act(async () => jest.advanceTimersByTime(wait));
      jest.useRealTimers();
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
      await act(async () => f.phase('active'));
      await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
      expect(f.actions.push).toHaveBeenCalledWith('diet-review');
      expect(
        f.session.getState().review?.drafts.flatMap(draft => draft.photos),
      ).toHaveLength(2);
    } finally {
      jest.useRealTimers();
      await f.view.unmount();
      f.close();
    }
  },
);

test('added photos are discarded when another tab was opened, even after coming back', async () => {
  const f = await pickTwo();
  try {
    await f.view.rerender(f.root('settings'));
    await f.view.rerender(f.root('diet'));
    await act(async () => f.picker.resolve(f.photos));
    await waitFor(() =>
      expect(f.native.discardPhotos).toHaveBeenCalledWith(
        f.photos.map(photo => photo.id),
      ),
    );
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    await f.view.unmount();
    f.close();
  }
});
