import { gate } from '../../../test-support/deferred';
import {
  screenReads,
  type JournalMode,
} from '../testSupport/screenReadsDuringHealthKitCommit';
import { screenReaderStorePerTest } from '../testSupport/screenReadWorkload';
import { readDuringHeldWorkoutPage } from '../testSupport/screenReadHeldPage';

jest.mock('../officialDatabaseClient', () => ({}));

const context = screenReaderStorePerTest();
const readDiet = () =>
  screenReads.find(screen => screen.name === 'dietDay')!.read(context.store);
const holdMs = 200;

describe.each<JournalMode>(['DELETE', 'WAL'])('journal %s', journal => {
  test('the real Diet reader receipt can outlive the minimum hold without racing a commit', async () => {
    const answered = gate();
    const delivery = gate();
    let delay = false;
    const interrupt = jest.fn();
    await context.open(journal, {
      threaded: true,
      // This is the actual single-statement Diet SELECT, after the SQL worker
      // answered. Its receipt stays pending independently of the writer.
      afterThreadRead: async sql => {
        if (delay && sql.includes('LEFT JOIN meal_entries m')) {
          answered.release();
          await delivery.wait;
        }
      },
      onInterrupt: interrupt,
    });
    const expected = await readDiet();
    expect(expected).toBe(1);
    delay = true;
    const { page, result } = readDuringHeldWorkoutPage(
      context,
      holdMs,
      readDiet,
    );
    try {
      await Promise.race([
        answered.wait,
        result.then(() => {
          throw new Error('Diet reader receipt was not held.');
        }),
      ]);
      await Promise.race([
        page.minimumElapsed,
        result.then(() => {
          throw new Error('Diet read settled before the minimum hold.');
        }),
      ]);
      expect(page.committedAt()).toBeUndefined();
      expect(context.served).toEqual([]);
      expect(interrupt).not.toHaveBeenCalled();
    } finally {
      delivery.release();
      await result;
    }
    const { value, end } = await result;
    expect(context.served).toEqual(['reader']);
    expect(value).toBe(expected);
    expect(page.committedAt()).toBeGreaterThanOrEqual(end);
    expect(interrupt).not.toHaveBeenCalled();
    expect(context.reader.counts).toEqual({ opened: 1, closed: 0, open: 1 });
  });

  test('a writer fallback releases the held page before waiting on writer admission', async () => {
    await context.open(journal, { threaded: true });
    const expected = await readDiet();
    expect(expected).toBe(1);
    // A retired owner causes the real read path to use writer admission.
    context.reader.retireWriter();
    const { page, result } = readDuringHeldWorkoutPage(
      context,
      holdMs,
      readDiet,
    );
    const { value, end } = await result;
    expect(context.served).toEqual(['writer']);
    expect(value).toBe(expected);
    expect(page.committedAt()).toBeLessThanOrEqual(end);
  });
});
