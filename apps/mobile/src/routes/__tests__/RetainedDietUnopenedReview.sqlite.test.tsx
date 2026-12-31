import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import '../../diet/testSupport/mockAlbumSelection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { storedResult } from '../../diet/testSupport/dietTestSupport';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  dayPhotoHarness,
  photosUnusable,
  selectAgain,
} from '../testSupport/retainedDietDayPhotos';
import { pairRows } from '../../../test-support/pairRows';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const message = '사진 2장을 준비했어요. 검토 화면을 열지 못했어요.';
const action = '음식 사진 2장 등록 검토';

/** Both flows end with two ready photos and a review route that refused once. */
async function refused(flow: 'classification' | 'album') {
  const f = await dayPhotoHarness(2);
  f.actions.push.mockReturnValueOnce(null);
  const view = await render(f.root('diet'));
  if (flow === 'classification') {
    await f.start();
    await f.release(f.scan, f.classification);
  } else {
    const photos = [storedResult('c'), storedResult('d')];
    f.stored.push(...photos.map(photo => photo.id));
    f.store(...f.stored);
    jest.mocked(f.native.pickPhotos).mockResolvedValueOnce(photos);
    await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
    await fireEvent.press(screen.getByTestId('diet-add'));
  }
  await screen.findByText(message);
  return { ...f, view };
}

const flows = ['classification', 'album'] as const;

test.each(flows)(
  'a refused %s review keeps its photos through interruptions and opens from its action',
  async flow => {
    const f = await refused(flow);
    try {
      expect(f.session.getState().review).toBeNull();
      for (const kind of ['inactive', 'background', 'lock'] as const) {
        await f.interrupt(kind);
        expect(screen.getByText(message)).toBeVisible();
        expect(screen.getByText(action)).toBeVisible();
      }
      expect(screen.queryByText(selectAgain)).toBeNull();
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText(action));
      await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(2));
      expect(
        f.session
          .getState()
          .review?.drafts.flatMap(draft => draft.photos.map(photo => photo.id))
          .sort(),
      ).toEqual([...f.stored].sort());
      expect(screen.queryByText(message)).toBeNull();
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
    } finally {
      await f.view.unmount();
      f.close();
    }
  },
);

test.each([
  ...pairRows(['tab', 'screen', 'date'] as const, flows),
  // Only an album review asks the tab's own visit whether it was left.
  ['tab', 'album'] as const,
])(
  'leaving by %s discards the kept %s photos once and removes the action',
  async (exit, flow) => {
    const f = await refused(flow);
    try {
      if (exit === 'tab') await f.view.rerender(f.root('settings'));
      if (exit === 'screen')
        await act(async () => {
          f.controller.push('settings-diet');
        });
      if (exit === 'date')
        await act(async () => f.session.update({ date: '2026-12-08' }));
      await waitFor(() =>
        expect(f.native.discardPhotos).toHaveBeenCalledTimes(1),
      );
      expect(
        [...jest.mocked(f.native.discardPhotos).mock.calls[0]![0]].sort(),
      ).toEqual([...f.stored].sort());
      if (exit === 'tab') await f.view.rerender(f.root('diet'));
      expect(screen.queryByText(message)).toBeNull();
      expect(screen.queryByText(action)).toBeNull();
      expect(screen.queryByText(photosUnusable)).toBeNull();
      expect(f.actions.push).toHaveBeenCalledTimes(1);
    } finally {
      await f.view.unmount();
      f.close();
    }
    expect(f.native.discardPhotos).toHaveBeenCalledTimes(1);
  },
);

test.each(flows)(
  'cleared data says that the kept %s photos cannot be used',
  async flow => {
    const f = await refused(flow);
    try {
      await act(async () => notifyLocalDataCleared());
      expect(await screen.findByText(photosUnusable)).toBeVisible();
      expect(screen.queryByText(message)).toBeNull();
      await waitFor(() =>
        expect(f.native.discardPhotos).toHaveBeenCalledTimes(1),
      );
    } finally {
      await f.view.unmount();
      f.close();
    }
  },
);

test.each(['local data', 'repository'] as const)(
  'losing the %s before the first photo is stored says nothing about prepared photos',
  async lost => {
    const f = await dayPhotoHarness(3);
    const copy = f.holdCopy(0);
    const view = await render(f.root('diet'));
    try {
      await f.start();
      await f.release(f.scan, f.classification);
      await waitFor(() => expect(f.copy).toHaveBeenCalledTimes(1));
      if (lost === 'local data')
        await act(async () => notifyLocalDataCleared());
      else await view.rerender(f.root('diet', true));
      await f.release(copy);
      expect(f.actions.push).not.toHaveBeenCalled();
      expect(screen.queryByText(photosUnusable)).toBeNull();
      expect(f.native.discardPhotos).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      f.close();
    }
  },
);
