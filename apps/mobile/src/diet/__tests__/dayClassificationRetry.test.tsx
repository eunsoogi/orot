import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockDayClassificationSelection';
import '../../../test-support/mocks/memoryDatabase';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  availableDayPhoto,
  renderDayClassification,
} from '../testSupport/dayClassificationSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { suggestMealDrafts } from '../mealRegistration';

jest.mock('../mealMenuRecognitionConsent', () => ({
  ...jest.requireActual('../mealMenuRecognitionConsent'),
  localMealMenuRecognitionConsent: jest.fn(),
}));

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

test('a retry after an unusable reply reviews each photo once and keeps the saved meals', async () => {
  const f = await renderDayClassification({ granted: true });
  cleanup = f.closeAll;
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a', 'b', 'c', 'd'] });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, revision: string | null) =>
      availableDayPhoto(f.store, id, revision),
  ) as unknown as typeof f.native.dayPhoto;
  const savedPhoto = preparedPhoto('0');
  f.store(savedPhoto.id);
  await f.repository.saveDrafts(
    suggestMealDrafts([savedPhoto]),
    () => 'saved-meal',
    '2026-12-07T04:00:00.000Z',
  );
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const saved = await f.repository.loadDay('2026-12-07', range);
  const described = (labels: string) => ({
    status: 'text' as const,
    text: `사진을 확인했어요.\n{"decisions":${labels}}`,
  });
  f.model.send
    .mockResolvedValueOnce({ status: 'text', text: '["food"]' })
    .mockResolvedValueOnce({ status: 'text', text: '["other"]' })
    .mockResolvedValueOnce(described('["food","other","food"]'))
    .mockResolvedValueOnce(described('["other"]'));

  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  const retry = await screen.findByRole('button', {
    name: '사진 분류에 실패했어요. 다시 시도',
  });
  expect(f.actions.push).not.toHaveBeenCalled();
  await fireEvent.press(retry);
  await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));

  expect(f.model.send).toHaveBeenCalledTimes(4);
  expect(
    f.session
      .getState()
      .review?.drafts.flatMap(draft => draft.photos)
      .map(photo => photo.assetLocalId),
  ).toEqual(['a', 'c']);
  expect(JSON.stringify(saved)).toContain('saved-meal');
  expect(await f.repository.loadDay('2026-12-07', range)).toEqual(saved);
});
