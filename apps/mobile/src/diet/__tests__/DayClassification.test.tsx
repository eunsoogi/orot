import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DayClassification } from '../DayClassification';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import {
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
  lookupNow,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { storedResult, hashOf } from '../testSupport/dietTestSupport';
import { mealPhotoNative } from '../mealPhotoNative';
import { conversationModelPhotoInput } from '../../aiFeatures/integration/conversationModelPhotoInput';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
  localMealMenuRecognitionConsent,
} from '../mealMenuRecognitionConsent';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';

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
  resolveCalendarModel: async () => ({ status: 'selection-required' }),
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

async function present() {
  const f = await dietScreenFixture();
  const grants = await lookupFixture();
  const consent = createMealMenuRecognitionConsent({
    scope: dayPhotoScope,
    receipts: grants.receipts,
    digest: sha256,
  });
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(grants.database);
  jest.mocked(localMealMenuRecognitionConsent).mockReturnValue(consent);
  const model = fakePhotoInput(() => ({ status: 'text', text: '["food"]' }));
  jest.mocked(conversationModelPhotoInput).mockReturnValue(model.input);
  jest.mocked(mealPhotoNative).mockReturnValue(f.native);
  const manual = jest.fn();
  await render(
    <DietProviders repository={f.repository} session={f.session}>
      <DayClassification day="2026-12-07" actions={f.actions} manual={manual} />
    </DietProviders>,
  );
  cleanup = () => {
    grants.close();
    f.close();
  };
  return { ...f, model, manual };
}

test('denied access shows pre-permission notice in modal and offers manual picking', async () => {
  const f = await present();
  expect(screen.queryByText(/축소본을 먼저 받고/)).toBeNull();
  await fireEvent.press(screen.getByText(/^(오늘|이날) 사진 분류$/));
  await screen.findByText(/축소본을 먼저 받고/);
  expect(f.native.dayPhotos).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('사진 확인하기'));
  await screen.findByText('사진 보관함 접근이 허용되지 않았어요.');
  await fireEvent.press(screen.getByText('직접 고르기'));
  expect(f.manual).toHaveBeenCalled();
  expect(f.model.send).not.toHaveBeenCalled();
});

test('limited access and explicit exclusion constrain the batch and review', async () => {
  const f = await present();
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValueOnce({ access: 'limited', ids: ['a'] })
    .mockResolvedValue({ access: 'limited', ids: ['a', 'b'] });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  f.native.dayPhoto = jest.fn(
    async (id: string, _day: string, hash: string | null) =>
      hash
        ? storedResult(id, null)
        : {
            assetLocalId: id,
            assetAt: lookupNow,
            contentHash: hashOf(id),
            jpeg: cleanJpeg(id === 'a' ? 1 : 2),
          },
  ) as unknown as typeof f.native.dayPhoto;
  await fireEvent.press(screen.getByText(/^(오늘|이날) 사진 분류$/));
  await fireEvent.press(await screen.findByText('사진 확인하기'));
  await screen.findByText(/허용한 사진 1장/);
  expect(f.native.dayPhotos).toHaveBeenCalledWith('2026-12-07');
  await fireEvent.press(screen.getByText('전송 내용 확인'));
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByText('사진 더 고르기'));
  await screen.findByText(/허용한 사진 2장/);
  expect(f.native.extendDayAccess).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked();
  expect(screen.getAllByRole('checkbox')[1]).toBeChecked();
  await fireEvent.press(screen.getByText('이 모델에 사진 전송 동의'));
  expect(f.model.send).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByText('시작'));
  await screen.findByText(/분류된 사진/);
  await fireEvent.press(screen.getByText('모두 보기'));
  expect(screen.getByText(/전송 안 됨/)).toBeVisible();
  expect(f.model.send).toHaveBeenCalledTimes(1);
  expect(f.model.send.mock.calls[0]![0].jpegBase64s).toEqual([cleanJpeg(2)]);
  expect(f.session.getState().review).toBeNull();
  await fireEvent.press(screen.getByText('선택한 사진 1장 등록 검토'));
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  expect(f.session.getState().review?.drafts[0]?.photos).toMatchObject([
    { assetLocalId: 'b', timeSource: 'asset' },
  ]);
});

function cloudPreview(id: string) {
  return {
    assetLocalId: id,
    assetAt: lookupNow,
    contentHash: hashOf(id),
    revision: 'cloud:' + id,
    jpeg: cleanJpeg(id.charCodeAt(0)),
  };
}

async function beginClassification() {
  await fireEvent.press(screen.getByText(/^(오늘|이날) 사진 분류$/));
  await fireEvent.press(await screen.findByText('사진 확인하기'));
  await fireEvent.press(await screen.findByText('이 모델에 사진 전송 동의'));
  await fireEvent.press(await screen.findByText('시작'));
}

test('cloud previews send only thumbnails and a failed original does not discard the next photo', async () => {
  const f = await present();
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
  await beginClassification();
  await screen.findByText(/분류된 사진/);
  expect(screen.getByText(/식사 후보 1 ·/)).toBeVisible();
  expect(screen.queryByText(/식사 후보 2 ·/)).toBeNull();
  expect(f.native.dayPhoto).toHaveBeenCalledTimes(3);
  expect(f.model.send.mock.calls[0]![0].jpegBase64s).toEqual(
    [97, 98, 99].map(n => cleanJpeg(n)),
  );
  await fireEvent.press(screen.getByText('선택한 사진 2장 등록 검토'));
  await fireEvent.press(await screen.findByText('받은 사진 1장만 등록 검토'));
  await waitFor(() =>
    expect(f.actions.push).toHaveBeenCalledWith('diet-review'),
  );
  expect(jest.mocked(f.native.dayPhoto).mock.calls.slice(3)).toEqual([
    ['a', '2026-12-07', 'cloud:a'],
    ['b', '2026-12-07', 'cloud:b'],
  ]);
  expect(f.session.getState().review).toMatchObject({
    failures: ['failed'],
    drafts: [{ photos: [{ assetLocalId: 'b' }] }],
  });
});

test('losing limited access after preview blocks the pending send', async () => {
  const f = await present();
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValueOnce({ access: 'limited', ids: ['a'] })
    .mockResolvedValue({ access: 'limited', ids: [] });
  f.native.dayPhoto = jest.fn(async () => ({
    assetLocalId: 'a',
    assetAt: lookupNow,
    contentHash: hashOf('a'),
    jpeg: cleanJpeg(1),
  })) as unknown as typeof f.native.dayPhoto;
  await beginClassification();
  await screen.findByText(/접근 범위가 달라졌어요/);
  expect(f.model.send).not.toHaveBeenCalled();
  expect(screen.queryByText('시작')).toBeNull();
});

test('distinct previews of the same downloaded original create just one draft photo', async () => {
  const f = await present();
  const dayPhotos = jest.mocked(f.native.dayPhotos);
  dayPhotos.mockResolvedValue({ access: 'full', ids: ['a', 'b'] });
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  f.model.send.mockResolvedValue({ status: 'text', text: '["food","food"]' });
  f.native.dayPhoto = jest.fn(
    async (id: string, _: string, hash: string | null) =>
      hash ? storedResult('f', null) : cloudPreview(id),
  ) as unknown as typeof f.native.dayPhoto;
  await beginClassification();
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
