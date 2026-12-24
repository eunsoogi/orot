import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { announceMealsSaved } from '../dietPrompts';
import { MealDetailRoute } from '../MealDetailRoute';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';
import { text } from '../testSupport/mealMenuRecognitionRunner';

jest.mock('../dietPrompts', () => ({
  announceMealsSaved: jest.fn(async () => undefined),
}));

/** Several meals saved together: a meal that stopped on the way never reads as complete. */
let f: Awaited<ReturnType<typeof mealMenuPauseFixture>>;
beforeEach(async () => {
  jest.mocked(announceMealsSaved).mockClear();
  f = await mealMenuPauseFixture();
  await f.addMeal('other', { photos: 1 });
  const clean = f.photoSource.cleanPhotos.getMockImplementation()!;
  const { photos } = (await f.store.readMeal('meal'))!;
  const known = new Set(photos.map(photo => photo.id));
  f.photoSource.cleanPhotos.mockImplementation(ids =>
    clean(ids.map(id => (known.has(id) ? id : photos[0]!.id))),
  );
});
afterEach(() => f.end());

async function startedBatch() {
  const held = await f.openHeld({
    mealIds: ['meal', 'other'],
    trigger: 'registration',
    next: 'saved',
  });
  const answered = async (reply: ConversationPhotoReply, requests: number) => {
    await waitFor(() => expect(held.sent()).toHaveLength(requests));
    await held.answer(reply);
  };
  await answered(text('김밥'), 1);
  return { held, answered };
}

const alerted = (summary: string) =>
  waitFor(() =>
    expect(jest.mocked(announceMealsSaved).mock.calls).toEqual([[2, summary]]),
  );

async function openDetail(mealId: string) {
  await screen.unmount();
  f.session.update({ openMealId: mealId });
  await render(
    <DietProviders repository={f.repository} session={f.session}>
      <MealDetailRoute actions={f.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-food-search');
}

test('a failed later request is told in the alert and on the detail of that meal, once', async () => {
  const { answered } = await startedBatch();
  await answered({ status: 'failed', reason: 'unavailable' }, 2);
  await answered(text('라면'), 3);
  await alerted(
    '메뉴도 찾아 넣었어요. 맞는지 확인해 주세요.\n사진 8장 중 4장으로 찾았어요.',
  );
  await openDetail('other');
  expect(screen.queryByTestId('diet-menu-result')).toBeNull();
  await openDetail('meal');
  expect(screen.getByTestId('diet-menu-result')).toHaveTextContent(
    /메뉴 1개를 찾아 넣었어요\. 맞는지 확인해 주세요\.\s*사진 7장 중 3장으로 찾았어요\./,
  );
  await openDetail('meal');
  expect(screen.queryByTestId('diet-menu-result')).toBeNull();
});

test('an account failure keeps its text below the photos used', async () => {
  const { held, answered } = await startedBatch();
  await answered({ status: 'failed', reason: 'auth' }, 2);
  await alerted(
    '사진 8장 중 3장으로 찾았어요.\nAI 계정에 다시 로그인해 주세요.',
  );
  expect(held.sent()).toHaveLength(2);
  await openDetail('meal');
  expect(screen.getByTestId('diet-menu-result')).toHaveTextContent(
    /사진 7장 중 3장으로 찾았어요\.\s*AI 계정에 다시 로그인해 주세요\./,
  );
});

test('skipping says how many photos were used', async () => {
  const { held } = await startedBatch();
  await waitFor(() => expect(held.sent()).toHaveLength(2));
  await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
  await alerted('사진 8장 중 3장으로 찾았어요.');
  await held.answer({ status: 'cancelled' });
  await openDetail('meal');
  expect(screen.getByTestId('diet-menu-result')).toHaveTextContent(
    /사진 7장 중 3장으로 찾았어요\./,
  );
});
