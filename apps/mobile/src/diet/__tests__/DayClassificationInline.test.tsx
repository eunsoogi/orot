import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockDayClassificationSelection';
import '../../../test-support/mocks/memoryDatabase';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AccessibilityInfo, Linking } from 'react-native';
import {
  availableDayPhoto,
  cloudPreview,
  deferred,
  renderDayClassification,
} from '../testSupport/dayClassificationSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { suggestMealDrafts } from '../mealRegistration';

jest.mock('../mealMenuRecognitionConsent', () => ({
  ...jest.requireActual('../mealMenuRecognitionConsent'),
  localMealMenuRecognitionConsent: jest.fn(),
}));
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function present(
  options?: Parameters<typeof renderDayClassification>[0],
) {
  const f = await renderDayClassification(options);
  cleanup = f.closeAll;
  return f;
}

test('starts inline immediately when already consented and updates percentage in button', async () => {
  const f = await present({ granted: true });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a', 'b', 'c', 'd'] });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, revision: string | null) =>
      availableDayPhoto(f.store, id, revision),
  ) as unknown as typeof f.native.dayPhoto;
  const batch1 = deferred<{ status: 'text'; text: string }>();
  const batch2 = deferred<{ status: 'text'; text: string }>();
  f.model.send
    .mockImplementationOnce(() => batch1.promise)
    .mockImplementationOnce(() => batch2.promise);

  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText(/^(오늘|이날) 사진 분류 0%$/);
  expect(screen.queryByText('사진 확인하기')).toBeNull();
  const busyButton = screen.getByTestId('diet-day-classification-button');
  expect(busyButton.props.accessibilityState).toMatchObject({
    busy: true,
    disabled: false,
  });
  expect(busyButton.props.accessibilityLabel).toBe('사진 분류 취소');
  expect(busyButton.props.accessibilityValue).toEqual({
    min: 0,
    max: 100,
    now: 0,
    text: '0%',
  });

  await act(async () => {
    batch1.resolve({ status: 'text', text: '["food","other","other"]' });
  });
  await screen.findByText(/^(오늘|이날) 사진 분류 75%$/);
  expect(
    screen.getByTestId('diet-day-classification-button').props
      .accessibilityValue,
  ).toEqual({ min: 0, max: 100, now: 75, text: '75%' });

  await act(async () => {
    batch2.resolve({ status: 'text', text: '["other"]' });
  });
  await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
  expect(f.actions.push).toHaveBeenCalledWith('diet-review');
  expect(
    f.session
      .getState()
      .review?.drafts[0]?.photos.map(photo => photo.assetLocalId),
  ).toEqual(['a']);
});

test('denied access reports inline without modal and announces once', async () => {
  const speak = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  const openSettings = jest
    .spyOn(Linking, 'openSettings')
    .mockResolvedValue(undefined);
  try {
    const f = await present();
    await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
    await screen.findByText('사진 보관함 접근이 허용되지 않았어요.');
    expect(f.native.dayPhotos).toHaveBeenCalledWith('2026-12-07');
    expect(screen.queryByText('사진 확인하기')).toBeNull();
    expect(speak).toHaveBeenCalledWith('사진 보관함 접근이 허용되지 않았어요.');
    expect(screen.queryByText('직접 고르기')).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', {
        name: /사진 보관함 접근이 허용되지 않았어요/,
      }),
    );
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(f.model.send).not.toHaveBeenCalled();
  } finally {
    speak.mockRestore();
    openSettings.mockRestore();
  }
});

test('unsupported model reports inline without scanning or opening a modal', async () => {
  const f = await present({ modelStatus: 'unsupported' });
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText('선택한 분류 모델은 사진을 볼 수 없어요.');
  expect(f.native.dayPhotos).not.toHaveBeenCalled();
  await fireEvent.press(
    screen.getByRole('button', {
      name: /선택한 분류 모델은 사진을 볼 수 없어요/,
    }),
  );
  expect(f.actions.push).toHaveBeenCalledWith('settings-provider');
});

test('the running percentage button cancels queued work and suppresses late review', async () => {
  const f = await present({ granted: true });
  // 15 photos -> 5 batches; bounded concurrency dispatches 4, leaving 1 queued.
  const ids = Array.from({ length: 15 }, (_, index) => `p${index}`);
  jest.mocked(f.native.dayPhotos).mockResolvedValue({ access: 'full', ids });
  f.native.dayPhoto = jest.fn(async (id: string) =>
    cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;
  const pending = deferred<{ status: 'text'; text: string }>();
  f.model.send.mockImplementation(() => pending.promise);

  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByLabelText('사진 분류 취소');
  await waitFor(() => expect(f.model.send).toHaveBeenCalledTimes(4));
  const signal = f.model.send.mock.calls[0]?.[0].signal;
  if (!signal) throw new Error('Expected a cancellable photo batch');
  const aborted = jest.fn();
  signal.addEventListener('abort', aborted);
  expect(screen.queryByTestId('diet-day-classification-cancel')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText('분류를 취소했어요.');
  expect(aborted).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/^(오늘|이날) 사진 분류$/)).toBeNull();
  expect(f.model.send).toHaveBeenCalledTimes(4);
  await act(async () => {
    pending.resolve({ status: 'text', text: '["food","food","food"]' });
  });
  expect(screen.queryByText(/분류된 사진/)).toBeNull();
  expect(f.model.send).toHaveBeenCalledTimes(4);
  expect(f.actions.push).not.toHaveBeenCalledWith('diet-review');
});

test('zero food candidates are reported inside the existing trigger without a results browser', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a'] });
  f.native.dayPhoto = jest.fn(async (id: string) =>
    cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;
  f.model.send.mockResolvedValue({ status: 'text', text: '["other"]' });

  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText('음식 사진을 찾지 못했어요.');
  expect(screen.queryByText(/^(오늘|이날) 사진 분류$/)).toBeNull();
  expect(
    within(screen.getByTestId('diet-day-classification-button')).getByText(
      '음식 사진을 찾지 못했어요.',
    ),
  ).toBeVisible();
  expect(screen.queryByTestId('diet-day-classification-notice')).toBeNull();
  expect(f.actions.push).not.toHaveBeenCalledWith('diet-review');
  expect(screen.queryByText('모두 보기')).toBeNull();
  expect(screen.queryByText(/분류된 사진/)).toBeNull();
});

test('empty day reports inline without opening a modal', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: [] });
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText('이날 찍은 사진이 없어요.');
  expect(screen.queryByText(/분류된 사진/)).toBeNull();
  expect(f.model.send).not.toHaveBeenCalled();
});

test.each([
  [
    { status: 'text', text: '["food","bad","other"]' },
    '사진 분류에 실패했어요. 다시 시도',
  ],
  [{ status: 'text', text: '["food"]' }, '사진 분류에 실패했어요. 다시 시도'],
  [
    { status: 'failed', reason: 'refused' },
    '모델이 사진 분류에 응답하지 않았어요.',
  ],
] as const)(
  'reports invalid or refused batches without fabricating photo judgments',
  async (reply, notice) => {
    const f = await present({ granted: true });
    jest.mocked(f.native.dayPhotos).mockResolvedValue({
      access: 'full',
      ids: ['a', 'b', 'c'],
    });
    f.native.dayPhoto = jest.fn(async (id: string) =>
      cloudPreview(id),
    ) as unknown as typeof f.native.dayPhoto;
    f.model.send.mockResolvedValue(reply);

    await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
    await screen.findByText(notice);
    expect(screen.getByRole('button', { name: notice })).toBeVisible();
    expect(screen.queryByText(/^(오늘|이날) 사진 분류$/)).toBeNull();
    expect(
      within(screen.getByTestId('diet-day-classification-button')).getByText(
        notice,
      ),
    ).toBeVisible();
    expect(screen.queryByTestId('diet-day-classification-notice')).toBeNull();
    expect(screen.queryByText('음식 사진을 찾지 못했어요.')).toBeNull();
    expect(screen.queryByText('모두 보기')).toBeNull();
    expect(screen.queryByText('직접 고르기')).toBeNull();
    expect(f.model.send).toHaveBeenCalledTimes(1);
  },
);

test('a retry after an unusable reply reviews each photo once and keeps the saved meals', async () => {
  const f = await present({ granted: true });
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
