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
