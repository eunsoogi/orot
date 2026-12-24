import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  dayPhotoHarness,
  photosUnusable,
  preparing,
  selectAgain,
} from '../testSupport/retainedDietDayPhotos';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

describe.each([2, 30])('%i food photos', count => {
  test.each(
    (['scan', 'classification', 'preparation'] as const).flatMap(step =>
      (['inactive', 'background', 'lock'] as const).map(
        kind => [step, kind] as const,
      ),
    ),
  )(
    'during the %s, %s and the return still open the review with every photo',
    async (step, kind) => {
      const f = await dayPhotoHarness(count);
      const copy = f.holdCopy(count - 1);
      const view = await render(f.root('diet'));
      try {
        await f.start();
        if (step === 'scan') await f.interrupt(kind);
        await f.release(f.scan);
        await waitFor(() => expect(f.classify).toHaveBeenCalledTimes(1));
        if (step === 'classification') await f.interrupt(kind);
        await f.release(f.classification);
        await waitFor(() => expect(f.copy).toHaveBeenCalledTimes(count));
        if (step === 'preparation') await f.interrupt(kind);
        await f.release(copy);
        await f.expectReview();
      } finally {
        await view.unmount();
        f.close();
      }
    },
  );

  test.each(['inactive', 'background'] as const)(
    'photos that are ready while the app is %s wait and open once on return',
    async phase => {
      const f = await dayPhotoHarness(count);
      const copy = f.holdCopy(count - 1);
      const view = await render(f.root('diet'));
      try {
        await f.start();
        await f.release(f.scan, f.classification);
        await waitFor(() => expect(f.copy).toHaveBeenCalledTimes(count));
        await f.move(phase);
        await f.release(copy);
        expect(f.actions.push).not.toHaveBeenCalled();
        expect(f.native.discardPhotos).not.toHaveBeenCalled();
        expect(screen.getByText(preparing)).toBeVisible();
        await f.move('active');
        await f.expectReview();
        await f.move('inactive', 'active');
        expect(f.actions.push).toHaveBeenCalledTimes(1);
      } finally {
        await view.unmount();
        f.close();
      }
    },
  );
});

test('a lock during preparation pauses the copy and repeats only the photo it interrupted', async () => {
  const f = await dayPhotoHarness(5);
  const held = f.holdCopy(2);
  const original = f.copy.getMockImplementation()!;
  let broken = true;
  f.copy.mockImplementation(async id => {
    if (id !== 'asset-2' || !broken) return original(id);
    await held.promise;
    return { status: 'failed', reason: 'protection_unavailable' } as never;
  });
  const view = await render(f.root('diet'));
  try {
    await f.start();
    await f.release(f.scan, f.classification);
    await waitFor(() => expect(f.copy).toHaveBeenCalledTimes(3));
    await f.move('inactive');
    await act(async () => f.lock());
    await f.move('background');
    await f.release(held);
    expect(f.copy).toHaveBeenCalledTimes(3);
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
    expect(screen.getByText(preparing)).toBeVisible();
    broken = false;
    await act(async () => f.unlock());
    await f.move('inactive', 'active');
    await f.expectReview();
    // Five photos plus the interrupted one; nothing already stored is copied again.
    expect(f.copy).toHaveBeenCalledTimes(6);
    expect(f.stored).toHaveLength(5);
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a photo that still cannot be stored after unlock offers to continue with the ready ones', async () => {
  const f = await dayPhotoHarness(3);
  const original = f.copy.getMockImplementation()!;
  f.copy.mockImplementation(async id =>
    id === 'asset-1' ? null : original(id),
  );
  const view = await render(f.root('diet'));
  try {
    await f.start();
    await f.release(f.scan, f.classification);
    await screen.findByText('받은 사진 2장만 등록 검토');
    await f.move('inactive');
    await act(async () => f.lock());
    await f.move('background');
    await act(async () => f.unlock());
    await f.move('active');
    expect(screen.getByText('받은 사진 2장만 등록 검토')).toBeVisible();
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
    // Retry keeps the two ready photos through another interruption.
    f.copy.mockImplementation(async id => {
      f.phase('inactive');
      f.phase('active');
      return original(id);
    });
    await fireEvent.press(screen.getByText('실패한 항목 다시 시도'));
    await waitFor(() => expect(f.stored).toHaveLength(3));
    await f.expectReview();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a route transition that does not leave the screen keeps the copied photos', async () => {
  const f = await dayPhotoHarness(2);
  const copy = f.holdCopy(1);
  const view = await render(f.root('diet'));
  try {
    await f.start();
    await f.release(f.scan, f.classification);
    await waitFor(() => expect(f.copy).toHaveBeenCalledTimes(2));
    const settled = f.controller.getSnapshot();
    const snapshot = jest
      .spyOn(f.controller, 'getSnapshot')
      .mockReturnValue({ ...settled, isTransitioning: true });
    await f.release(copy);
    expect(f.actions.push).not.toHaveBeenCalled();
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
    snapshot.mockRestore();
    await view.rerender(f.root('diet'));
    await f.expectReview();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('photos found after a new consent survive an inactive phase in the sheet and during the copy', async () => {
  const f = await dayPhotoHarness(2, false);
  const copy = f.holdCopy(1);
  const view = await render(f.root('diet'));
  try {
    await f.start();
    await f.release(f.scan);
    await screen.findByTestId('diet-day-consent-accept');
    await f.move('inactive', 'active');
    expect(f.classify).not.toHaveBeenCalled();
    await f.release(f.classification);
    // The press resolves with its whole job, so interrupt it from the copy.
    const pressed = fireEvent.press(
      screen.getByTestId('diet-day-consent-accept'),
    );
    f.phase('inactive');
    copy.resolve();
    f.phase('active');
    await pressed;
    await f.expectReview();
  } finally {
    await view.unmount();
    f.close();
  }
});

test.each(['tab', 'screen', 'date', 'local data', 'repository'] as const)(
  'leaving by %s while photos wait discards them once and never opens the review',
  async exit => {
    const f = await dayPhotoHarness(3);
    const copy = f.holdCopy(2);
    const view = await render(f.root('diet'));
    try {
      await f.start();
      await f.release(f.scan, f.classification);
      await waitFor(() => expect(f.copy).toHaveBeenCalledTimes(3));
      await f.move('inactive');
      await f.release(copy);
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
      if (exit === 'tab') await view.rerender(f.root('settings'));
      if (exit === 'screen')
        await act(async () => {
          f.controller.push('settings-diet');
        });
      if (exit === 'date')
        await act(async () => f.session.update({ date: '2026-12-08' }));
      if (exit === 'local data')
        await act(async () => notifyLocalDataCleared());
      if (exit === 'repository') await view.rerender(f.root('diet', true));
      await f.move('active');
      await waitFor(() =>
        expect(f.native.discardPhotos).toHaveBeenCalledTimes(1),
      );
      expect(
        [...jest.mocked(f.native.discardPhotos).mock.calls[0]![0]].sort(),
      ).toEqual([...f.stored].sort());
      if (exit === 'tab') await view.rerender(f.root('diet'));
      await f.move('inactive', 'active');
      expect(f.actions.push).not.toHaveBeenCalled();
      expect(f.session.getState().review).toBeNull();
      // Leaving is a choice. Only lost data asks for a new selection.
      const lost = exit === 'local data' || exit === 'repository';
      expect(screen.queryAllByText(photosUnusable)).toHaveLength(lost ? 1 : 0);
      expect(screen.queryByText(selectAgain)).toBeNull();
    } finally {
      await view.unmount();
      f.close();
    }
    expect(f.native.discardPhotos).toHaveBeenCalledTimes(1);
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
