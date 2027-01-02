import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

const transitions = installDisplayTransitions();
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const photo = preparedPhoto('a');
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  const saved = await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  if (saved.status !== 'saved') throw new Error(saved.status);
  fixture.session.update({ openMealId: saved.mealIds[0]! });
});
afterEach(() => fixture.close());

test('without a consent the find button names the recipient and opens the model settings', async () => {
  fixture.actions.push.mockImplementation(name => ({ name, key: name }));
  const analysis = fakeDietMenuAnalysis({
    gate: passedGate('consent_required'),
  });
  await render(
    <DietProviders
      repository={fixture.repository}
      session={fixture.session}
      analysis={analysis}
    >
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  expect(screen.queryByTestId('diet-menu-consent-missing')).toBeNull();
  await fireEvent.press(await screen.findByTestId('diet-meal-ai-menu'));
  const notice = await screen.findByTestId('diet-menu-consent-missing');
  expect(
    within(notice).getByText(
      'Synthetic recipient로 식단 사진을 보내는 데 아직 동의하지 않았어요. 모델 설정에서 메뉴 분류 모델을 선택해 저장하면 동의할 수 있어요.',
    ),
  ).toBeVisible();
  // Leaving the app or a lock keeps the reason where it was.
  await transitions(() =>
    expect(screen.getByTestId('diet-menu-consent-missing')).toBeVisible(),
  );
  expect(fixture.actions.push).not.toHaveBeenCalled();
  expect(fixture.session.getState().analysis).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '모델 설정 열기' }));
  expect(fixture.actions.push.mock.calls).toEqual([['settings-provider']]);
  // The consent alone starts nothing: the person presses the button again.
  analysis.check.mockResolvedValue(passedGate('ready'));
  expect(analysis.run).not.toHaveBeenCalled();
  expect(screen.queryByTestId('diet-menu-consent-missing')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenLastCalledWith('diet-menu-analysis'),
  );
});
