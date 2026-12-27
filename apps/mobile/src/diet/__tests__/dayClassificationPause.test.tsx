import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockDayClassificationSelection';
import '../../../test-support/mocks/memoryDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import {
  availableDayPhoto,
  cloudPreview,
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

const letters = (count: number) =>
  Array.from({ length: count }, (_, index) => String.fromCharCode(97 + index));

/** Real scan, checks and batches; only Photos, the model and the file store are fakes. */
async function present(ids: string[]) {
  const f = await renderDayClassification({ granted: true });
  const access = { access: 'full' as const, ids };
  const list = jest.mocked(f.native.dayPhotos).mockResolvedValue(access);
  const previews = jest.fn(async (asked: readonly string[]) =>
    asked.map(cloudPreview),
  );
  f.native.dayPhotoPreviews = previews;
  f.native.dayPhoto = jest.fn(
    async (id: string, _day: string, hash: string | null) =>
      availableDayPhoto(f.store, id, hash),
  ) as unknown as typeof f.native.dayPhoto;
  f.model.send.mockImplementation((async (call: { jpegBase64s: string[] }) => ({
    status: 'text',
    text: JSON.stringify({ decisions: call.jpegBase64s.map(() => 'food') }),
  })) as never);
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  return {
    ...f,
    access,
    list,
    previews,
    press: () =>
      fireEvent.press(screen.getByTestId('diet-day-classification-button')),
    async expectReview() {
      await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
      expect(
        f.session.getState().review?.drafts.flatMap(draft => draft.photos),
      ).toHaveLength(ids.length);
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
    },
  };
}

const move = (...phases: ('active' | 'inactive' | 'background')[]) =>
  act(async () => {
    for (const phase of phases) app.move(phase);
  });

test('a photo list that arrives in the background reads no preview until the return', async () => {
  const f = await present(['a']);
  const listed = deferred<typeof f.access>();
  f.list.mockReturnValueOnce(listed.promise);
  try {
    await f.press();
    await waitFor(() => expect(f.list).toHaveBeenCalledTimes(1));
    await move('inactive', 'background');
    await act(async () => listed.resolve(f.access));
    expect(f.previews).not.toHaveBeenCalled();
    await move('active');
    await f.expectReview();
    expect(f.previews).toHaveBeenCalledTimes(1);
  } finally {
    f.closeAll();
  }
});

test('previews continue after the return with the group that was not read yet', async () => {
  const ids = letters(26);
  const f = await present(ids);
  const second = deferred<void>();
  f.previews
    .mockImplementationOnce(async asked => asked.map(cloudPreview))
    .mockImplementationOnce(async () => {
      await second.promise;
      return [];
    });
  try {
    await f.press();
    await waitFor(() => expect(f.previews).toHaveBeenCalledTimes(2));
    await move('inactive', 'background');
    await act(async () => second.resolve());
    expect(f.previews).toHaveBeenCalledTimes(2);
    await move('active');
    await f.expectReview();
    expect(f.previews.mock.calls.map(([asked]) => asked[0])).toEqual([
      'a',
      'm',
      'm',
      'y',
    ]);
  } finally {
    f.closeAll();
  }
});

test('checks that end in the background send no photo, and run again before the send', async () => {
  const f = await present(['a']);
  const checked = deferred<typeof f.access>();
  f.list.mockResolvedValueOnce(f.access).mockReturnValueOnce(checked.promise);
  try {
    await f.press();
    await waitFor(() => expect(f.list).toHaveBeenCalledTimes(2));
    await move('inactive', 'background');
    await act(async () => checked.resolve(f.access));
    expect(f.model.send).not.toHaveBeenCalled();
    await move('active');
    await f.expectReview();
    expect(f.list).toHaveBeenCalledTimes(3);
    expect(f.model.send).toHaveBeenCalledTimes(1);
  } finally {
    f.closeAll();
  }
});

test('photo access that was withdrawn while the app was away stops the send', async () => {
  const f = await present(['a']);
  const checked = deferred<typeof f.access>();
  f.list
    .mockResolvedValueOnce(f.access)
    .mockReturnValueOnce(checked.promise)
    .mockResolvedValue({ access: 'denied', ids: [] });
  try {
    await f.press();
    await waitFor(() => expect(f.list).toHaveBeenCalledTimes(2));
    await move('inactive', 'background');
    await act(async () => checked.resolve(f.access));
    await move('active');
    await waitFor(() => expect(f.list).toHaveBeenCalledTimes(3));
    await screen.findByTestId('diet-day-classification-button');
    expect(f.model.send).not.toHaveBeenCalled();
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    f.closeAll();
  }
});

test('each interruption that breaks a send repeats it once, and a later failure is final', async () => {
  const f = await present(['a']);
  const failed = { status: 'failed', reason: 'offline' } as const;
  const sends = [deferred<typeof failed>(), deferred<typeof failed>()];
  for (const send of sends)
    f.model.send.mockReturnValueOnce(send.promise as never);
  f.model.send.mockResolvedValueOnce(failed as never);
  try {
    await f.press();
    for (const [index, send] of sends.entries()) {
      await waitFor(() =>
        expect(f.model.send).toHaveBeenCalledTimes(index + 1),
      );
      await move('inactive', 'background');
      await act(async () => send.resolve(failed));
      expect(f.model.send).toHaveBeenCalledTimes(index + 1);
      await move('active');
    }
    await waitFor(() => expect(f.model.send).toHaveBeenCalledTimes(3));
    // The third send failed without an interruption.
    await act(async () => {});
    await move('inactive', 'background', 'active');
    expect(f.model.send).toHaveBeenCalledTimes(3);
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    f.closeAll();
  }
});
