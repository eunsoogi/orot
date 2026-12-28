import { suspendScreenReads } from '../committedScreenRead';
import { createNativeProtectedDataWitness } from '../nativeProtectedData';
import { beginOverviewAnswerReads } from '../overviewAnswerReads';
import {
  deliverLocks,
  lock,
  losses,
  settle,
  stalled,
  withAnswerReads,
} from '../testSupport/overviewAnswerReadsFixture';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('../nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));
beforeEach(deliverLocks);

// `closeScreenReader` would close every connection itself, so these tests only
// let the close that each cause started finish.

test.each(['ends', 'is stopped'])(
  'the connection closes when the answer %s, after its running read',
  how =>
    withAnswerReads(async ({ count, names }) => {
      const answer = new AbortController();
      const end = beginOverviewAnswerReads(answer.signal);
      const running = await stalled(names, answer.signal);
      if (how === 'ends') end();
      else answer.abort();
      await settle();
      expect(count.closed).toBe(0);
      running.release();
      expect(await running.rows).toEqual(['a', 'b']);
      await settle();
      expect(count).toMatchObject({ opened: 1, closed: 1 });
      // A later read of the same source has its own connection, as before.
      await names(answer.signal);
      expect(count).toMatchObject({ opened: 2, closed: 2 });
      // So has the next answer.
      const next = new AbortController().signal;
      const endNext = beginOverviewAnswerReads(next);
      await names(next);
      await names(next);
      expect(count).toMatchObject({ opened: 3, closed: 2 });
      endNext();
      await settle();
      expect(count).toMatchObject({ opened: 3, closed: 3 });
    }),
);

test('a lock closes the connection of every running answer', () =>
  withAnswerReads(async ({ count, names }) => {
    const signals = [new AbortController(), new AbortController()].map(
      ({ signal }) => signal,
    );
    const ends = signals.map(beginOverviewAnswerReads);
    for (const signal of signals) await names(signal);
    expect(count).toMatchObject({ opened: 2, closed: 0 });
    lock();
    await settle();
    expect(count).toMatchObject({ opened: 2, closed: 2 });
    expect(losses.size).toBe(0);
    ends.forEach(end => end());
  }));

test('without a lock event no connection is kept', () =>
  withAnswerReads(async ({ count, names }) => {
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue(null);
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    await names(signal);
    await names(signal);
    expect(count).toMatchObject({ opened: 2, closed: 2 });
    end();
  }));

// Clear, restore and backup all run their work in `suspendScreenReads`.
test('suspended work starts with the connection closed and blocks new opens', () =>
  withAnswerReads(async ({ count, names }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    await names(signal);
    let during: Promise<unknown[]> | undefined;
    await suspendScreenReads(async () => {
      expect(count).toMatchObject({ opened: 1, closed: 1 });
      // A read arriving during exclusive work waits instead of opening.
      during = names(signal);
      await settle();
      expect(count).toMatchObject({ opened: 1, closed: 1 });
    });
    expect(await during).toEqual(['a', 'b']);
    expect(count).toMatchObject({ opened: 2, closed: 1 });
    end();
    await settle();
    expect(count).toMatchObject({ opened: 2, closed: 2 });
  }));

test('a replaced database is never read through the earlier connection', () =>
  withAnswerReads(async ({ count, names, source }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    await names(signal);
    source.owner = {};
    await names(signal);
    expect(count).toMatchObject({ opened: 2, closed: 1 });
    // An owner that goes away during a read ends its connection as well.
    await names(signal, async () => {
      source.current = false;
    });
    await settle();
    expect(count).toMatchObject({ opened: 2, closed: 2 });
    end();
  }));

test('a close without a receipt fails the work that needs it closed', () =>
  withAnswerReads(async ({ names, source }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    await names(signal);
    source.failClose = true;
    const work = jest.fn(async () => {});
    await expect(suspendScreenReads(work)).rejects.toThrow('no close receipt');
    expect(work).not.toHaveBeenCalled();
    end();
  }));
