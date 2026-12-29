import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import { render, screen } from '@testing-library/react-native';
import { readMealPeriod } from '@orot/storage';
import { excludedMealNotice } from '../../healthEvidence/analysisExclusions';
import { DietHomeRoute } from '../DietHomeRoute';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { fakeNative } from '../testSupport/dietTestSupport';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';

/** Earlier versions ended a slow search as `timeout`. The app no longer writes it, but the
 * meals that carry it must keep opening everywhere, and nothing rewrites them. */
const earlier =
  '{"status":"failed","finishedAt":"2026-12-07T06:00:30.000Z","reason":"timeout"}';
let f: Awaited<ReturnType<typeof mealMenuPauseFixture>>;
beforeEach(async () => {
  f = await mealMenuPauseFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fakeNative().native);
  await f.database.execute(
    'UPDATE meal_entries SET menu_recognition_json = ? WHERE id = ?',
    [earlier, 'meal'],
  );
});
afterEach(async () => {
  const { rows } = await f.database.execute(
    'SELECT menu_recognition_json AS state FROM meal_entries',
  );
  f.end();
  expect(rows).toEqual([{ state: earlier }]);
});

const open = (Route: typeof DietHomeRoute | typeof MealDetailRoute) =>
  render(
    <DietProviders repository={f.repository} session={f.session}>
      <Route actions={f.actions} />
    </DietProviders>,
  );

test('its day lists the meal', async () => {
  await open(DietHomeRoute);
  expect(await screen.findByTestId('diet-meal-card-meal')).toBeVisible();
});

test('its detail says that no menu came back and offers the search again', async () => {
  f.session.update({ openMealId: 'meal' });
  await open(MealDetailRoute);
  expect(await screen.findByTestId('diet-menu-result')).toHaveTextContent(
    /메뉴를 받지 못했어요\./,
  );
  expect(screen.getByTestId('diet-menu-retry')).toHaveTextContent('다시 찾기');
});

test('a report names it as left out, also after the launch cleanup', async () => {
  await f.store.recoverInterrupted();
  const { records } = await readMealPeriod(f.database, {
    fromInclusive: '2026-12-07T00:00:00Z',
    toExclusive: '2026-12-08T00:00:00Z',
    limit: 10,
  });
  expect(excludedMealNotice(records)).toMatch(/메뉴 확인 시간 초과/);
});
