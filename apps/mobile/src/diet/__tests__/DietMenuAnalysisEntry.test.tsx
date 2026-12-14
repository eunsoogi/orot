import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { announceMealsSaved } from '../dietPrompts';
import { MealDetailRoute } from '../MealDetailRoute';
import { MealReviewRoute } from '../MealReviewRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import type { MealMenuRecognitionGate } from '../mealMenuRecognitionGate';
import { suggestMealDrafts } from '../mealRegistration';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  announceMealsSaved: jest.fn(async () => undefined),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  jest.mocked(announceMealsSaved).mockClear();
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());

async function renderWith(
  gate: MealMenuRecognitionGate,
  screenNode: 'home' | 'review',
) {
  const analysis = fakeDietMenuAnalysis({ gate });
  await render(
    <DietProviders
      repository={fixture.repository}
      session={fixture.session}
      analysis={analysis}
    >
      {screenNode === 'home' ? (
        <DietHomeRoute actions={fixture.actions} />
      ) : (
        <MealReviewRoute actions={fixture.actions} />
      )}
    </DietProviders>,
  );
  return analysis;
}

async function addOnePhoto() {
  await screen.findByTestId('diet-empty');
  fixture.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
  await fireEvent.press(screen.getByTestId('diet-add'));
}

test('a saved meal has no editable detail until registration analysis ends', async () => {
  fixture.actions.push.mockImplementation(name => ({ name, key: name }));
  const analysis = await renderWith(passedGate('consent_required'), 'home');
  await addOnePhoto();
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  expect(fixture.actions.push).toHaveBeenCalledTimes(1);
  await render(
    <DietProviders
      repository={fixture.repository}
      session={fixture.session}
      analysis={analysis}
    >
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenLastCalledWith('diet-menu-analysis'),
  );
  expect(fixture.actions.push.mock.calls.map(call => call[0])).toEqual([
    'diet-meal',
    'diet-menu-analysis',
  ]);
  expect(analysis.check).toHaveBeenCalledWith('registration');
  expect(analysis.check).not.toHaveBeenCalledWith('manual');
  expect(screen.queryByTestId('diet-meal-screen')).toBeNull();
  expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
  const { openMealId, analysis: request } = fixture.session.getState();
  expect(request).toMatchObject({
    mealIds: [openMealId],
    trigger: 'registration',
    next: 'detail',
  });
  expect((await fixture.repository.readMeal(openMealId!))?.photos).toHaveLength(
    1,
  );
  await act(async () => fixture.session.changed({ analysis: null }));
  expect(await screen.findByTestId('diet-meal-food-search')).toBeEnabled();
  expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
});

test('with automatic analysis off only the detail opens', async () => {
  await renderWith({ status: 'disabled' }, 'home');
  await addOnePhoto();
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  expect(fixture.actions.push).not.toHaveBeenCalledWith('diet-menu-analysis');
  expect(fixture.session.getState().analysis).toBeNull();
});

function reviewPhotos() {
  const list = [
    preparedPhoto('a', '2026-12-07T03:00:00.000Z'),
    preparedPhoto('c', '2026-12-07T10:00:00.000Z'),
  ];
  fixture.store(...list.map(photo => photo.id));
  fixture.session.update({
    review: { drafts: suggestMealDrafts(list), registered: 0, failures: [] },
  });
}

test('saving several meals replaces the review with the analysis', async () => {
  reviewPhotos();
  await renderWith(passedGate('ready'), 'review');
  await fireEvent.press(await screen.findByTestId('diet-review-save'));
  await waitFor(() =>
    expect(fixture.actions.replace).toHaveBeenCalledWith('diet-menu-analysis'),
  );
  // The saved alert waits for the analysis to end.
  expect(announceMealsSaved).not.toHaveBeenCalled();
  expect(fixture.session.getState().analysis).toMatchObject({
    trigger: 'registration',
    next: 'saved',
  });
  expect(fixture.session.getState().analysis?.mealIds).toHaveLength(2);
});

test('without analysis the review announces the meals at once', async () => {
  reviewPhotos();
  await renderWith({ status: 'unsupported' }, 'review');
  await fireEvent.press(await screen.findByTestId('diet-review-save'));
  await waitFor(() => expect(announceMealsSaved).toHaveBeenCalledWith(2));
  expect(fixture.actions.replace).not.toHaveBeenCalled();
});
