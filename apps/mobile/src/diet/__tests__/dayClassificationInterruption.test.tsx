import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockDayClassificationSelection';
import '../../../test-support/mocks/memoryDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import {
  availableDayPhoto,
  deferred,
  renderDayClassification,
} from '../testSupport/dayClassificationSupport';

jest.mock('../mealMenuRecognitionConsent', () => ({
  ...jest.requireActual('../mealMenuRecognitionConsent'),
  localMealMenuRecognitionConsent: jest.fn(),
}));

let app: ReturnType<typeof captureDisplayTransitions>;
beforeEach(() => {
  app = captureDisplayTransitions();
});
afterEach(() => app.restore());

const button = 'diet-day-classification-button';

async function present() {
  const f = await renderDayClassification({ granted: true });
  jest
    .mocked(f.native.dayPhotos)
    .mockResolvedValue({ access: 'full', ids: ['a'] });
  const read = jest.fn(async (id: string, _day: string, hash: string | null) =>
    availableDayPhoto(f.store, id, hash),
  );
  f.native.dayPhoto = read as unknown as typeof f.native.dayPhoto;
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  return { ...f, read };
}

const away = async () => {
  await act(async () => app.move('inactive'));
  await act(async () => app.move('background'));
};

test('a send that failed because the app went away is repeated after the return', async () => {
  const f = await present();
  const sent = deferred<{ status: 'failed'; reason: 'offline' }>();
  f.model.send.mockReturnValueOnce(sent.promise as never);
  try {
    await fireEvent.press(screen.getByTestId(button));
    await waitFor(() => expect(f.model.send).toHaveBeenCalledTimes(1));
    const label = screen.getByText('이날 사진 분류 0%');
    await away();
    await act(async () =>
      sent.resolve({ status: 'failed', reason: 'offline' }),
    );
    expect(f.model.send).toHaveBeenCalledTimes(1);
    expect(label).toBeVisible();
    await act(async () => app.move('active'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    expect(f.model.send).toHaveBeenCalledTimes(2);
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
  } finally {
    f.closeAll();
  }
});

test('a preview that could not be read in the background is read again after the return', async () => {
  const f = await present();
  const preview = deferred<void>();
  f.read.mockImplementationOnce(async () => {
    await preview.promise;
    return null as never;
  });
  try {
    await fireEvent.press(screen.getByTestId(button));
    await waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
    await away();
    await act(async () => preview.resolve());
    expect(screen.queryByText('사진을 확인하지 못했어요.')).toBeNull();
    await act(async () => app.move('active'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    expect(f.model.send).toHaveBeenCalledTimes(1);
  } finally {
    f.closeAll();
  }
});

test('cancelling while the app is away ends the run without another send', async () => {
  const f = await present();
  const sent = deferred<{ status: 'failed'; reason: 'offline' }>();
  f.model.send.mockReturnValueOnce(sent.promise as never);
  try {
    await fireEvent.press(screen.getByTestId(button));
    await waitFor(() => expect(f.model.send).toHaveBeenCalledTimes(1));
    await away();
    await fireEvent.press(screen.getByTestId(button));
    await screen.findByText('분류를 취소했어요.');
    await act(async () => app.move('active'));
    expect(f.model.send).toHaveBeenCalledTimes(1);
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    f.closeAll();
  }
});

test('a send broken in the background is not repeated without consent', async () => {
  const f = await present();
  const sent = deferred<{ status: 'failed'; reason: 'offline' }>();
  f.model.send.mockReturnValueOnce(sent.promise as never);
  try {
    await fireEvent.press(screen.getByTestId(button));
    await waitFor(() => expect(f.model.send).toHaveBeenCalledTimes(1));
    await away();
    // Only the stored answer changes, so nothing else can stop the repeat.
    const consent = jest.spyOn(f.consent, 'has').mockResolvedValue(false);
    await act(async () =>
      sent.resolve({ status: 'failed', reason: 'offline' }),
    );
    await act(async () => app.move('active'));
    await waitFor(() => expect(consent).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByText('이날 사진 분류 0%')).toBeNull(),
    );
    expect(f.model.send).toHaveBeenCalledTimes(1);
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    f.closeAll();
  }
});
