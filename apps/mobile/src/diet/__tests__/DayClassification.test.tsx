import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockDayClassificationSelection';
import '../../../test-support/mocks/memoryDatabase';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  availableDayPhoto,
  cloudPreview,
  renderDayClassification,
} from '../testSupport/dayClassificationSupport';
import { storedResult } from '../testSupport/dietTestSupport';
import {
  cleanJpeg,
  consentTo,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';

jest.mock('../mealMenuRecognitionConsent', () => ({
  ...jest.requireActual('../mealMenuRecognitionConsent'),
  localMealMenuRecognitionConsent: jest.fn(),
}));
const transitions = installDisplayTransitions();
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

test('without a consent it sends nothing and leads to the model settings, and sends once it was given there', async () => {
  const f = await present({ granted: false });
  f.actions.push.mockImplementation(name => ({ name, key: name }));
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a'] });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, revision: string | null) =>
      availableDayPhoto(f.store, id, revision),
  ) as unknown as typeof f.native.dayPhoto;
  const button = () => screen.getByTestId('diet-day-classification-button');

  await fireEvent.press(button());
  const consentMissing =
    '분류 모델 설정에서 모델을 다시 선택해 저장해 주세요. 전송 동의가 필요하면 저장할 때 확인해요.';
  const reason = await screen.findByText(consentMissing);
  await transitions(() => {
    expect(screen.getByText(consentMissing)).toBe(reason);
    expect(f.model.send).not.toHaveBeenCalled();
  });
  expect(button()).toHaveProp('accessibilityHint', '분류 모델 설정 열기');
  await fireEvent.press(button());
  expect(f.actions.push.mock.calls).toEqual([['settings-provider']]);

  await consentTo(f.consent, f.model.input);
  expect(f.model.send).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByText(/사진 분류$/)).toBeVisible());
  await fireEvent.press(button());
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenLastCalledWith('diet-review'),
  );
  expect(f.model.send).toHaveBeenCalledTimes(1);
});

test('limited access opens Registration with just the admitted food photo', async () => {
  const f = await present({ granted: true });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'limited', ids: ['a'] });
  f.model.send.mockResolvedValue({ status: 'text', text: '["food"]' });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, revision: string | null) =>
      availableDayPhoto(f.store, id, revision),
  ) as unknown as typeof f.native.dayPhoto;
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
  expect(f.actions.push).toHaveBeenCalledWith('diet-review');
  expect(screen.queryByText(/분류된 사진/)).toBeNull();
  expect(f.native.extendDayAccess).not.toHaveBeenCalled();
  expect(
    f.session
      .getState()
      .review?.drafts[0]?.photos.map(photo => photo.assetLocalId),
  ).toEqual(['a']);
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
  expect(f.model.send.mock.calls[0]![0].jpegBase64s).toEqual(
    [97, 98, 99].map(n => cleanJpeg(n)),
  );
  await fireEvent.press(await screen.findByText('받은 사진 1장만 등록 검토'));
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  expect(
    jest
      .mocked(f.native.dayPhoto)
      .mock.calls.some(([id, , hash]) => id === 'c' && hash),
  ).toBe(false);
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
  await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
  expect(f.actions.push).toHaveBeenCalledWith('diet-review');
  expect(f.session.getState().review).toMatchObject({
    registered: 1,
    failures: [],
    drafts: [{ photos: [{ assetLocalId: 'a' }] }],
  });
  expect(f.native.discardPhotos).toHaveBeenCalledTimes(1);
});

test('uses the admitted local Apple classification model and needs no consent for it', async () => {
  const apple = appleImageInputFixture({
    reply: async () => ({ text: '```json\n["food","other","unsure"]\n```' }),
  });
  const f = await present({ selectedModel: apple.onDevice });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a', 'b', 'c'] });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, revision: string | null) =>
      availableDayPhoto(f.store, id, revision),
  ) as unknown as typeof f.native.dayPhoto;
  const photos = ['a', 'b', 'c'].map(id => cloudPreview(id).jpeg);
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
  expect(f.actions.push).toHaveBeenCalledWith('diet-review');
  expect(apple.native.getImageInputSupport).toHaveBeenCalledWith('on-device');
  expect(apple.requests).toEqual([
    {
      route: 'on-device',
      prompt: expect.stringContaining('커피, 차, 주스, 물도 음료입니다.'),
      jpegBase64s: photos,
    },
  ]);
  expect(screen.queryByText('모두 보기')).toBeNull();
  expect(screen.queryByText(/분류된 사진/)).toBeNull();
  expect(screen.queryByLabelText(/음식 아님$/)).toBeNull();
  expect(screen.queryByLabelText(/판단 어려움$/)).toBeNull();
  expect(
    f.session
      .getState()
      .review?.drafts[0]?.photos.map(photo => photo.assetLocalId),
  ).toEqual(['a']);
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

test('limited access can be extended from the same button when there are no food candidates', async () => {
  const f = await present({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'limited', ids: ['a'] });
  f.model.send.mockResolvedValue({ status: 'text', text: '["other"]' });
  f.native.dayPhoto = jest.fn(async (id: string) =>
    cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  await screen.findByText('음식 사진을 찾지 못했어요.');
  expect(
    screen.getByTestId('diet-day-classification-button').props
      .accessibilityHint,
  ).toBe('사진 더 고르기');
  await fireEvent.press(screen.getByTestId('diet-day-classification-button'));
  expect(f.native.extendDayAccess).toHaveBeenCalledTimes(1);
});
