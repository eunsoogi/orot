import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockDayClassificationSelection';
import '../../../test-support/mocks/memoryDatabase';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { findExcludedMealPhotos } from '@orot/storage';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { suggestMealDrafts } from '../mealRegistration';
import { MealReviewRoute } from '../MealReviewRoute';
import { DayClassification } from '../DayClassification';
import { DietProviders } from '../testSupport/dietScreenSupport';
import {
  availableDayPhoto,
  cloudPreview,
  deferred,
  renderDayClassification,
} from '../testSupport/dayClassificationSupport';
import type {
  ConversationPhotoFailure,
  ConversationPhotoReply,
} from '../../aiFeatures/integration/conversationModelPhotoInput';

jest.mock('../mealMenuRecognitionConsent', () => ({
  ...jest.requireActual('../mealMenuRecognitionConsent'),
  localMealMenuRecognitionConsent: jest.fn(),
}));

const transitions = installDisplayTransitions();
let fixture: Awaited<ReturnType<typeof renderDayClassification>> | undefined;
afterEach(() => {
  fixture?.closeAll();
  fixture = undefined;
});

const food = {
  status: 'text',
  text: '{"decisions":["food","other","unsure"]}',
} as const;
const end = '사진 분류를 다시 하면 남은 사진을 확인해요.';
const classify = () => screen.getByTestId('diet-day-classification-button');

type Case = 'invalid' | 'thumbnail' | 'complete' | ConversationPhotoFailure;
async function present(
  issue: Case,
  structuredOutput?: true,
  openLater = false,
) {
  const f = (fixture = await renderDayClassification({
    granted: true,
    structuredOutput,
  }));
  const ids =
    issue === 'complete'
      ? ['a', 'b', 'c']
      : issue === 'thumbnail'
        ? ['a', 'b', 'c', 'd']
        : ['a', 'b', 'c', 'd', 'e', 'f'];
  const day = '2026-12-07';
  const range = { from: day, to: day };
  if (openLater) {
    f.actions.push.mockReturnValueOnce(null);
    const earlier = preparedPhoto('0');
    f.store(earlier.id);
    await f.repository.saveDrafts(
      suggestMealDrafts([earlier]),
      () => 'earlier-meal',
      '2026-12-07T01:00:00.000Z',
    );
  }
  const before = await f.repository.loadDay(day, range);
  jest.mocked(f.native.dayPhotos).mockResolvedValue({ access: 'full', ids });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, revision: string | null) =>
      issue === 'thumbnail' && id === 'd' && !revision
        ? null
        : availableDayPhoto(f.store, id, revision),
  ) as unknown as typeof f.native.dayPhoto;
  const later = deferred<ConversationPhotoReply>();
  f.model.send.mockImplementation(async call =>
    call.jpegBase64s[0] === cloudPreview('a').jpeg ? food : later.promise,
  );
  await fireEvent.press(classify());
  const twoBatches = ids.length === 6;
  if (twoBatches) {
    await waitFor(() =>
      expect(classify()).toHaveProp(
        'accessibilityValue',
        expect.objectContaining({ now: 50 }),
      ),
    );
    await act(async () =>
      later.resolve(
        issue === 'invalid'
          ? { status: 'text', text: 'unreadable' }
          : { status: 'failed', reason: issue as ConversationPhotoFailure },
      ),
    );
  }
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  if (openLater) {
    expect(f.session.getState().review).toBeNull();
    await fireEvent.press(await screen.findByText('음식 사진 1장 등록 검토'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(2));
  }
  expect(f.model.send).toHaveBeenCalledTimes(twoBatches ? 2 : 1);
  for (const [call] of f.model.send.mock.calls) {
    if (structuredOutput)
      expect(call.responseFormat?.name).toBe('meal_photo_classification');
    else expect(call.responseFormat).toBeUndefined();
  }
  expect(
    f.session
      .getState()
      .review?.drafts.flatMap(draft => draft.photos)
      .map(photo => photo.assetLocalId),
  ).toEqual(['a']);
  expect(await f.repository.loadDay(day, range)).toEqual(before);
  const review = f.view;
  await review.rerender(
    <DietProviders repository={f.repository} session={f.session}>
      <MealReviewRoute actions={f.actions} />
    </DietProviders>,
  );
  return { f, review };
}

test.each([
  ['invalid', undefined, `사진 3장은 확인하지 못했어요. ${end}`],
  [
    'offline',
    true,
    `사진 3장은 확인하지 못했어요. 인터넷 연결을 확인해 주세요. ${end}`,
  ],
  ['thumbnail', undefined, `사진 1장은 확인하지 못했어요. ${end}`],
  [
    'quota',
    undefined,
    `사진 3장은 확인하지 못했어요. 분류 모델 사용 한도에 도달했어요. ${end}`,
  ],
  [
    'auth',
    true,
    `사진 3장은 확인하지 못했어요. 분류 모델 계정을 확인해 주세요. ${end}`,
  ],
  [
    'unavailable',
    undefined,
    `사진 3장은 확인하지 못했어요. 분류 모델 설정에서 모델을 다시 선택해 저장해 주세요. 전송 동의가 필요하면 저장할 때 확인해요. ${end}`,
  ],
  [
    'refused',
    true,
    `사진 3장은 확인하지 못했어요. 모델이 사진 분류에 응답하지 않았어요. ${end}`,
  ],
  ['invalid', true, `사진 3장은 확인하지 못했어요. ${end}`],
] as const)(
  'shows the missing notice in actual Registration after %s',
  async (issue, structured, message) => {
    const { review } = await present(issue, structured);
    expect(review.getByText(message)).toBeVisible();
    expect(review.getByText(message)).toHaveProp('accessibilityRole', 'alert');
    expect(review.getByTestId('diet-review-save')).not.toBeDisabled();
  },
);

test('every photo judged, including unsure, opens review without an unchecked notice', async () => {
  const { review } = await present('complete');
  expect(review.queryByText(/확인하지 못했어요/)).toBeNull();
  expect(review.getByTestId('diet-review-save')).not.toBeDisabled();
});

test('a deferred review keeps its notice, saves without changing earlier meals, and sends unchecked but not registered photos again', async () => {
  const { f, review } = await present('invalid', true, true);
  const message = `사진 3장은 확인하지 못했어요. ${end}`;
  const shown = review.getByText(message);
  expect(shown).toBeVisible();
  await transitions(() => {
    expect(review.getByText(message)).toBe(shown);
    expect(review.getByText(message)).toBeVisible();
  });
  const day = '2026-12-07';
  const range = { from: day, to: day };
  const before = await f.repository.loadDay(day, range);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    await fireEvent.press(review.getByTestId('diet-review-save'));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(review.getByText(message)).toBeVisible();
    const after = await f.repository.loadDay(day, range);
    expect(after.meals.filter(meal => meal.meal.id === 'earlier-meal')).toEqual(
      before.meals,
    );
    expect(
      after.meals.flatMap(meal => meal.photos).map(photo => photo.assetLocalId),
    ).toEqual(expect.arrayContaining(['a']));
    const confirm = alert.mock.calls[0]![2]?.[0]?.onPress;
    await act(async () => confirm?.());
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalled());
    await review.rerender(
      <DietProviders repository={f.repository} session={f.session}>
        <DayClassification day={day} actions={f.actions} />
      </DietProviders>,
    );
    f.actions.push.mockClear();
    f.model.send.mockClear().mockImplementation(async call => ({
      status: 'text',
      text: JSON.stringify({ decisions: call.jpegBase64s.map(() => 'other') }),
    }));
    await fireEvent.press(f.view.getByTestId('diet-day-classification-button'));
    await f.view.findByText('음식 사진을 찾지 못했어요.');
    const sent = f.model.send.mock.calls.flatMap(([call]) => call.jpegBase64s);
    expect(sent.sort()).toEqual(
      ['b', 'c', 'd', 'e', 'f'].map(id => cloudPreview(id).jpeg).sort(),
    );
    expect(f.actions.push).not.toHaveBeenCalled();
    expect(await f.repository.loadDay(day, range)).toEqual(after);
    const excluded = await findExcludedMealPhotos(f.database, {
      assetLocalIds: ['a', 'b', 'c', 'd', 'e', 'f'],
    });
    expect(excluded.assetLocalIds.size).toBe(0);
  } finally {
    alert.mockRestore();
  }
});
