import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  cloudPreview,
  renderDayClassification,
} from '../testSupport/dayClassificationSupport';
import { storedResult } from '../testSupport/dietTestSupport';
import { cleanJpeg } from '../testSupport/mealMenuRecognitionTestSupport';

import { appleImageInputFixture } from '../../providers/apple/testing/appleImageInputFixture';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));
jest.mock('../mealMenuRecognitionConsent', () => ({
  ...jest.requireActual('../mealMenuRecognitionConsent'),
  localMealMenuRecognitionConsent: jest.fn(),
}));
jest.mock('../../calendarModelSettings/resolveCalendarModel', () => ({
  resolveCalendarModel: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/conversationModelPhotoInput', () => ({
  ...jest.requireActual(
    '../../aiFeatures/integration/conversationModelPhotoInput',
  ),
  conversationModelPhotoInput: jest.fn(),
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

test('first-time consent gates sending and starts inline immediately upon acceptance without a second start tap', async () => {
  const f = await present({ granted: false });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a'] });
  f.native.dayPhoto = jest.fn(async (id: string) =>
    cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;

  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText('이 모델에 사진 전송 동의');
  expect(f.model.send).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByText('이 모델에 사진 전송 동의'));
  expect(screen.queryByText('시작')).toBeNull();
  await screen.findByText(/분류된 사진/);
  expect(f.model.send).toHaveBeenCalledTimes(1);
});

test('limited access classifies immediately and allows extending access', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValueOnce({ access: 'limited', ids: ['a'] })
    .mockResolvedValueOnce({ access: 'limited', ids: ['a'] })
    .mockResolvedValue({ access: 'limited', ids: ['a', 'b'] });
  f.model.send
    .mockResolvedValueOnce({ status: 'text', text: '["food"]' })
    .mockResolvedValueOnce({ status: 'text', text: '["food","food"]' });
  f.native.dayPhoto = jest.fn(async (id: string) =>
    cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;

  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText(/허용한 사진 1장만 확인했어요\./);
  await fireEvent.press(screen.getByText('사진 더 고르기'));
  await screen.findByText(/허용한 사진 2장만 확인했어요\./);
  expect(f.native.extendDayAccess).toHaveBeenCalledTimes(1);
});

test('cloud previews send only thumbnails and failed original opens retry UI', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a', 'b', 'c'] });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  f.model.send.mockResolvedValue({
    status: 'text',
    text: '["food","food","other"]',
  });
  f.native.dayPhoto = jest.fn(
    async (id: string, _day: string, hash: string | null) => {
      if (!hash) return cloudPreview(id);
      if (id === 'a') throw new Error('download failed');
      return storedResult(id, null);
    },
  ) as unknown as typeof f.native.dayPhoto;
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText(/분류된 사진/);
  expect(f.model.send.mock.calls[0]![0].jpegBase64s).toEqual(
    [97, 98, 99].map(n => cleanJpeg(n)),
  );
  await fireEvent.press(screen.getByText('선택한 사진 2장 등록 검토'));
  await fireEvent.press(await screen.findByText('받은 사진 1장만 등록 검토'));
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  expect(f.session.getState().review).toMatchObject({
    failures: ['failed'],
    drafts: [{ photos: [{ assetLocalId: 'b' }] }],
  });
});

test('losing limited access before batch send reports inline without sending', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValueOnce({ access: 'limited', ids: ['a'] })
    .mockResolvedValue({ access: 'limited', ids: [] });
  f.native.dayPhoto = jest.fn(async () =>
    cloudPreview('a'),
  ) as unknown as typeof f.native.dayPhoto;
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText(
    /사진 접근 범위가 달라졌어요\. 다시 눌러 확인해 주세요\./,
  );
  expect(f.model.send).not.toHaveBeenCalled();
});

test('distinct previews of the same downloaded original create just one draft photo', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a', 'b'] });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  f.model.send.mockResolvedValue({ status: 'text', text: '["food","food"]' });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, hash: string | null) =>
      hash ? storedResult('f', null) : cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await fireEvent.press(await screen.findByText('선택한 사진 2장 등록 검토'));
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  expect(f.session.getState().review).toMatchObject({
    registered: 1,
    failures: [],
    drafts: [{ photos: [{ assetLocalId: 'a' }] }],
  });
  expect(f.native.discardPhotos).toHaveBeenCalledTimes(1);
});

test('uses the admitted local Apple classification model and sends nothing before local consent', async () => {
  const apple = appleImageInputFixture({
    reply: async () => ({ text: '```json\n["food","other","unsure"]\n```' }),
  });
  const f = await present({ selectedModel: apple.onDevice });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a', 'b', 'c'] });
  f.native.dayPhoto = jest.fn(async (id: string) =>
    cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;
  const photos = ['a', 'b', 'c'].map(id => cloudPreview(id).jpeg);
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  expect(await screen.findByText(/사진은 외부로 보내지 않아요/)).toBeVisible();
  expect(screen.queryByText('이 모델에 사진 전송 동의')).toBeNull();
  expect(apple.native.analyzeImages).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('이 iPhone에서 사진 분류 동의'));
  await screen.findByText('분류된 사진', { exact: false });
  expect(apple.native.getImageInputSupport).toHaveBeenCalledWith('on-device');
  expect(apple.requests).toEqual([
    {
      route: 'on-device',
      prompt: expect.stringContaining('커피, 차, 주스, 물도 음료입니다.'),
      jpegBase64s: photos,
    },
  ]);
  expect(screen.getByText('선택한 사진 1장 등록 검토')).toBeVisible();
  await fireEvent.press(screen.getByText('모두 보기'));
  expect(screen.getByLabelText(/음식 아님$/)).toBeVisible();
  expect(screen.getByLabelText(/판단 어려움$/)).toBeVisible();
  expect(f.model.send).not.toHaveBeenCalled();
});

test.each([
  ['modelUnsupported', '선택한 분류 모델은 사진을 볼 수 없어요.'],
  ['unsupportedOS', '분류 모델과 전송 동의를 다시 확인해 주세요.'],
] as const)(
  'keeps an ineligible selected native Apple route closed (%s)',
  async (status, notice) => {
    const apple = appleImageInputFixture({ support: { 'on-device': status } });
    const f = await present({ selectedModel: apple.onDevice });
    await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
    expect(await screen.findByText(notice)).toBeVisible();
    expect(f.native.dayPhotos).not.toHaveBeenCalled();
    expect(apple.native.analyzeImages).not.toHaveBeenCalled();
  },
);
