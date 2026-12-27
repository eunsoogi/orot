import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { RootTabPresentationAction } from '../../routes/RetainedRootTabPresentation';
import { deferred } from '../../../test-support/deferred';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import { announceMealsSaved } from '../dietPrompts';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { suggestMealDrafts } from '../mealRegistration';
import { MealReviewRoute } from '../MealReviewRoute';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';
import {
  cleanJpeg,
  consentTo,
  storeSwitchWithConsent,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { mealPhotoAdapters } from '../testSupport/mealPhotoAdapters';

jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  announceMealsSaved: jest.fn(async () => undefined),
}));

/** A registration whose consent check is still open when the person leaves the app. */
async function heldRegistration() {
  const f = await mealMenuPauseFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(f.camera.native);
  const adapter = mealPhotoAdapters['Claude API']!();
  const { ports, input } = await f.agreedModel(adapter);
  await storeSwitchWithConsent(f, await consentTo(f.consent, input));
  let photo = 0;
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (!f.readable()) throw new Error('Protected data is unavailable.');
    return ids.map(() => cleanJpeg(photo++));
  });
  const held = deferred();
  const has = f.receipts.has;
  const reads = jest
    .spyOn(f.receipts, 'has')
    .mockImplementation(async digest => {
      await held.promise;
      if (!f.readable()) throw new Error('Protected data is unavailable.');
      return has(digest);
    });
  // Like the app's navigation, which refuses a move while the app is not in front.
  const move = (name: string) =>
    AppState.currentState === 'active' ? { name, key: name } : null;
  f.actions.push.mockImplementation(move as never);
  f.actions.replace.mockImplementation(move as never);
  const wrap = (node: React.ReactElement) => (
    <DietProviders
      repository={f.repository}
      session={f.session}
      analysis={ports}
    >
      {node}
    </DietProviders>
  );
  return {
    ...f,
    adapter,
    wrap,
    tab: Object.assign(() => AppState.currentState === 'active', {
      presentationCurrent: () => true,
    }),
    allowChecks: () => held.resolve(),
    /** Leaves while the check is open, lets it end, and comes back. */
    async interrupt(how: 'background' | 'lock') {
      await waitFor(() => expect(reads).toHaveBeenCalled());
      await f.leave(how);
      await act(async () => {
        held.resolve();
        await new Promise(resolve => setTimeout(resolve, 20));
      });
      expect(adapter.submitted()).toEqual([]);
      await f.comeBack();
    },
    /** Meals registered in this test, without the one the fixture starts with. */
    async registered() {
      const { rows } = await f.database.execute(
        "SELECT id FROM meal_entries WHERE id <> 'meal'",
      );
      return rows.map(row => String(row.id));
    },
  };
}

test.each(['background', 'lock'] as const)(
  'several album meals are stored once and analyzed after a %s and the return',
  async how => {
    jest.mocked(announceMealsSaved).mockClear();
    const f = await heldRegistration();
    try {
      const photos = [
        preparedPhoto('a', '2026-12-07T03:00:00.000Z'),
        preparedPhoto('c', '2026-12-07T10:00:00.000Z'),
      ];
      f.camera.store(...photos.map(photo => photo.id));
      f.session.update({
        review: {
          drafts: suggestMealDrafts(photos),
          registered: 0,
          failures: [],
        },
      });
      const view = await render(
        f.wrap(<MealReviewRoute actions={f.actions} />),
      );
      await fireEvent.press(await screen.findByTestId('diet-review-save'));
      await f.interrupt(how);

      await waitFor(() =>
        expect(f.session.getState().analysis?.mealIds).toHaveLength(2),
      );
      await waitFor(() =>
        expect(f.actions.replace).toHaveLastReturnedWith(
          expect.objectContaining({ name: 'diet-menu-analysis' }),
        ),
      );
      expect(announceMealsSaved).not.toHaveBeenCalled();
      await view.rerender(
        f.wrap(<DietMenuAnalysisRoute actions={f.actions} />),
      );
      await waitFor(() => expect(announceMealsSaved).toHaveBeenCalledTimes(1));
      expect(await f.registered()).toHaveLength(2);
      expect(f.adapter.submitted().map(sent => sent.photos.length)).toEqual([
        1, 1,
      ]);
    } finally {
      f.end();
    }
  },
);

test.each(['background', 'lock'] as const)(
  'one added photo is stored once and analyzed after a %s and the return',
  async how => {
    const f = await heldRegistration();
    try {
      const view = await render(
        f.wrap(
          // The app keeps the Diet tab mounted, so its add can wait for the return.
          <RootTabPresentationAction.Provider value={f.tab}>
            <DietHomeScreen actions={f.actions} />
          </RootTabPresentationAction.Provider>,
        ),
      );
      f.camera.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
      await fireEvent.press(await screen.findByTestId('diet-add'));
      await f.interrupt(how);

      await waitFor(() =>
        expect(f.actions.push).toHaveLastReturnedWith(
          expect.objectContaining({ name: 'diet-meal' }),
        ),
      );
      await view.rerender(f.wrap(<MealDetailRoute actions={f.actions} />));
      await waitFor(() =>
        expect(f.actions.push).toHaveBeenLastCalledWith('diet-menu-analysis'),
      );
      await view.rerender(
        f.wrap(<DietMenuAnalysisRoute actions={f.actions} />),
      );
      await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
      expect(await f.registered()).toHaveLength(1);
      expect(f.adapter.submitted().map(sent => sent.photos.length)).toEqual([
        1,
      ]);
    } finally {
      f.end();
    }
  },
);

test('사진 추가 in the detail of a meal stores the photo and analyzes only when asked', async () => {
  const f = await heldRegistration();
  f.allowChecks();
  try {
    f.session.update({ openMealId: 'meal' });
    const view = await render(f.wrap(<MealDetailRoute actions={f.actions} />));
    const stored = async () =>
      (await f.repository.readMeal('meal'))!.photos.length;
    const before = await stored();
    f.camera.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
    await fireEvent.press(await screen.findByTestId('diet-meal-add-photo'));
    await waitFor(async () => expect(await stored()).toBe(before + 1));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(f.actions.push).not.toHaveBeenCalled();
    expect(f.session.getState().analysis ?? null).toBeNull();
    expect(f.adapter.submitted()).toEqual([]);

    await fireEvent.press(await screen.findByTestId('diet-meal-ai-menu'));
    await waitFor(() =>
      expect(f.actions.push).toHaveBeenLastCalledWith('diet-menu-analysis'),
    );
    await view.rerender(f.wrap(<DietMenuAnalysisRoute actions={f.actions} />));
    await waitFor(() => expect(f.adapter.submitted()).not.toEqual([]));
  } finally {
    f.end();
  }
});
