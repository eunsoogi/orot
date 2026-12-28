import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import * as prompts from '../../diet/dietPrompts';
import type { MealMenuRecognitionGate } from '../../diet/mealMenuRecognitionGate';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../../diet/testSupport/dietMenuAnalysisSupport';
import { storedResult } from '../../diet/testSupport/dietTestSupport';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/dietPrompts', () => ({
  ...jest.requireActual('../../diet/dietPrompts'),
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
}));
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const chooseAddPhotoSource = jest.mocked(prompts.chooseAddPhotoSource);
const askForAnotherShot = jest.mocked(prompts.askForAnotherShot);

test.each(['one album photo', 'two camera shots'] as const)(
  'a lock that breaks the automatic analysis check after saving %s repeats it',
  async source => {
    const f = await createHarness();
    const analysis = fakeDietMenuAnalysis({ gate: passedGate() });
    const check = deferred<MealMenuRecognitionGate>();
    analysis.check.mockReturnValueOnce(check.promise);
    const photos = [storedResult('c'), storedResult('d')].slice(
      0,
      source === 'one album photo' ? 1 : 2,
    );
    f.store(...photos.map(photo => photo.id));
    if (source === 'one album photo')
      jest.mocked(f.native.pickPhotos).mockResolvedValueOnce(photos);
    else {
      chooseAddPhotoSource.mockResolvedValueOnce('camera');
      askForAnotherShot.mockResolvedValueOnce(true);
      jest
        .mocked(f.native.capturePhoto)
        .mockResolvedValueOnce([photos[0]!])
        .mockResolvedValueOnce([photos[1]!]);
    }
    const view = await render(
      <DietMenuAnalysisContext.Provider value={() => analysis}>
        {f.root('diet')}
      </DietMenuAnalysisContext.Provider>,
    );
    try {
      await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
      await fireEvent.press(screen.getByTestId('diet-add'));
      await waitFor(() => expect(analysis.check).toHaveBeenCalledTimes(1));
      await act(async () => {
        f.phase('inactive');
        f.lock();
        f.phase('background');
      });
      await act(async () => check.resolve({ status: 'unavailable' }));
      expect(analysis.check).toHaveBeenCalledTimes(1);
      expect(f.actions.push).not.toHaveBeenCalled();
      await act(async () => {
        f.unlock();
        f.phase('active');
      });
      await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
      expect(f.actions.push).toHaveBeenCalledWith('diet-meal');
      expect(analysis.check).toHaveBeenCalledTimes(2);
      const mealId = `meal-${photos[0]!.id}`;
      expect(f.session.getState().analysis).toMatchObject({
        mealIds: [mealId],
        trigger: 'registration',
      });
      const meal = await f.repository.readMeal(mealId);
      expect(meal?.photos).toHaveLength(photos.length);
    } finally {
      await view.unmount();
      f.close();
    }
  },
);

async function breakDuplicateCheck() {
  const f = await createHarness();
  const photos = [storedResult('c'), storedResult('d')];
  f.store(...photos.map(photo => photo.id));
  jest.mocked(f.native.pickPhotos).mockResolvedValueOnce(photos);
  const broken = deferred<void>();
  const check = jest
    .spyOn(f.repository, 'withoutRegistered')
    .mockImplementationOnce(async () => {
      await broken.promise;
      throw new Error('disk I/O error');
    });
  const view = await render(f.root('diet'));
  await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  await act(async () => {
    f.phase('inactive');
    f.lock();
    f.phase('background');
  });
  await act(async () => broken.resolve());
  expect(f.native.discardPhotos).not.toHaveBeenCalled();
  return { ...f, check, photos, view };
}

test('a lock that breaks the duplicate check repeats it with the same photos', async () => {
  const f = await breakDuplicateCheck();
  try {
    await act(async () => {
      f.unlock();
      f.phase('active');
    });
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    expect(f.actions.push).toHaveBeenCalledWith('diet-review');
    expect(f.check).toHaveBeenCalledTimes(2);
    expect(
      f.session.getState().review?.drafts.flatMap(draft => draft.photos),
    ).toHaveLength(2);
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
  } finally {
    await f.view.unmount();
    f.close();
  }
});

test('photos of a broken duplicate check are discarded once another tab is opened', async () => {
  const f = await breakDuplicateCheck();
  try {
    await f.view.rerender(f.root('settings'));
    await act(async () => {
      f.unlock();
      f.phase('active');
    });
    await waitFor(() =>
      expect(f.native.discardPhotos).toHaveBeenCalledWith(
        f.photos.map(photo => photo.id),
      ),
    );
    expect(f.native.discardPhotos).toHaveBeenCalledTimes(1);
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    await f.view.unmount();
    f.close();
  }
});
