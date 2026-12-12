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
  return {
    ...f,
    model,
    manual,
    close: () => {
      grants.close();
      f.close();
    },
  };
}

test('denied access offers manual picking without sending', async () => {
  const f = await present();
  try {
    await fireEvent.press(screen.getByText(/^(오늘|이날) 사진 분류$/));
    await screen.findByText('사진 보관함 접근이 허용되지 않았어요.');
    await fireEvent.press(screen.getByText('직접 고르기'));
    expect(f.manual).toHaveBeenCalled();
    expect(f.model.send).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('limited access and explicit exclusion constrain the batch and review', async () => {
  const f = await present();
  try {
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
  } finally {
    f.close();
  }
});
