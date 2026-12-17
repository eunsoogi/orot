import { deferred } from '../../../test-support/deferred';
import { createMealCardStampBatch } from '../mealCardStampBatch';
import type { MealPhotoStampResult } from '../mealPhotoNative';

it('coalesces visible cards and publishes ready cards before a slow result', async () => {
  const events = jest.fn();
  const cold = deferred();
  let frame: FrameRequestCallback | undefined;
  const raf = jest
    .spyOn(globalThis, 'requestAnimationFrame')
    .mockImplementation(callback => {
      frame = callback;
      return 1;
    });
  const ready: MealPhotoStampResult = {
    status: 'ready',
    stamped: 'file:///card.card-stamp.jpg',
  };
  const prepare = jest.fn<
    Promise<void>,
    Parameters<Parameters<typeof createMealCardStampBatch>[0]>
  >(async (_requests, report) => {
    report('warm', ready);
    await cold.promise;
    report('slow', { status: 'failed', reason: 'failed' });
  });
  try {
    const queue = createMealCardStampBatch(prepare);
    for (const id of ['slow', 'warm'])
      queue({
        request: { id, text: 'synthetic', key: id },
        current: () => true,
        deliver: result => events(id, result),
      });
    queue({
      request: { id: 'retired', text: 'synthetic', key: 'old' },
      current: () => false,
      deliver: result => events('retired', result),
    });
    expect(raf).toHaveBeenCalledTimes(1);
    frame?.(0);
    await Promise.resolve();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0]?.[0].map(row => row.id)).toEqual([
      'slow',
      'warm',
    ]);
    expect(events.mock.calls).toEqual([['warm', ready]]);
    cold.resolve();
    await cold.promise;
    expect(events).toHaveBeenLastCalledWith('slow', {
      status: 'failed',
      reason: 'failed',
    });
  } finally {
    cold.resolve();
    raf.mockRestore();
  }
});

it.each([false, true])(
  'does not send a retired card to native preparation after the frame (owned peer %s)',
  async keepPeer => {
    let frame: FrameRequestCallback | undefined;
    const raf = jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation(callback => {
        frame = callback;
        return 1;
      });
    const retired = jest.fn();
    const current = jest.fn();
    const ready: MealPhotoStampResult = {
      status: 'ready',
      stamped: 'file:///card.card-stamp.jpg',
    };
    const prepare = jest.fn<
      Promise<void>,
      Parameters<Parameters<typeof createMealCardStampBatch>[0]>
    >(async (requests, deliver) => {
      for (const request of requests) deliver(request.id, ready);
    });
    try {
      let owns = true;
      const enqueue = createMealCardStampBatch(prepare);
      const request = { id: 'old', text: 'synthetic', key: 'exact-stamp' };
      enqueue({ request, current: () => owns, deliver: retired });
      if (keepPeer)
        enqueue({
          request: { id: 'peer', text: 'synthetic', key: 'peer-stamp' },
          current: () => true,
          deliver: current,
        });
      frame?.(0);
      owns = false;
      await Promise.resolve();
      expect(
        prepare.mock.calls.map(([rows]) => rows.map(row => row.id)),
      ).toEqual(keepPeer ? [['peer']] : []);
      expect(retired).not.toHaveBeenCalled();
      expect(current.mock.calls).toEqual(keepPeer ? [[ready]] : []);

      // A new exact owner of the same id/key may still request its own card.
      const reentered = jest.fn();
      enqueue({ request, current: () => true, deliver: reentered });
      frame?.(1);
      await Promise.resolve();
      expect(prepare.mock.calls.at(-1)?.[0]).toEqual([request]);
      expect(reentered).toHaveBeenCalledWith(ready);
      expect(retired).not.toHaveBeenCalled();
    } finally {
      raf.mockRestore();
    }
  },
);
