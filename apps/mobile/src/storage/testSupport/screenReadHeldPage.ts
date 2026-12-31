import { gate } from '../../../test-support/deferred';
import {
  holdWorkoutPage,
  time,
  type screenReaderStorePerTest,
} from './screenReadWorkload';

/** Starts a real HealthKit page and measures a committed screen read without
 * releasing the writer before the reader settles. A real writer fallback is
 * observed before the writer admission awaits, so unexpected fallback can
 * finish and fail the identity assertion instead of deadlocking the test.
 * The original minimum timed hold is independent of the read measurement. */
export function readDuringHeldWorkoutPage<T>(
  context: ReturnType<typeof screenReaderStorePerTest>,
  holdMs: number,
  read: () => Promise<T>,
) {
  const receipt = gate();
  const page = holdWorkoutPage(context.store, holdMs, receipt.wait);
  const result = (async () => {
    try {
      await Promise.race([
        page.held,
        page.done.then(() => {
          throw new Error('The HealthKit page finished before its hold.');
        }),
      ]);
      context.served.length = 0;
      context.onServed = by => {
        if (by === 'writer') receipt.release();
      };
      return await time(read);
    } finally {
      context.onServed = undefined;
      receipt.release();
      await page.done;
    }
  })();
  return { page, result };
}
