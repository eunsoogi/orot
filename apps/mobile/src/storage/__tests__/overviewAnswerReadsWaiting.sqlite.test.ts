import { suspendScreenReads } from '../committedScreenRead';
import { beginOverviewAnswerReads } from '../overviewAnswerReads';
import {
  deliverLocks,
  lock,
  losses,
  settle,
  stalled,
  unlock,
  withAnswerReads,
} from '../testSupport/overviewAnswerReadsFixture';

jest.mock('../officialDatabaseClient', () => ({}));
jest.mock('../nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));
beforeEach(deliverLocks);

const unavailable = 'Protected data is unavailable.';
const refused = { status: 'rejected', reason: new Error(unavailable) };

test('reads that wait while the device locks open nothing until it unlocks', () =>
  withAnswerReads(async ({ count, names }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    const running = await stalled(names, signal);
    const waiting = Promise.allSettled([1, 2, 3].map(() => names(signal)));
    lock();
    running.release();
    expect(await running.rows).toEqual(['a', 'b']);
    expect(await waiting).toEqual([refused, refused, refused]);
    // So does a read that starts now, if its caller did not see the lock yet.
    await expect(names(signal)).rejects.toThrow(unavailable);
    expect(count).toEqual({ opened: 1, closed: 1, reads: 1 });
    expect(losses.size).toBe(0);

    unlock();
    expect(await names(signal)).toEqual(['a', 'b']);
    expect(await names(signal)).toEqual(['a', 'b']);
    expect(count).toEqual({ opened: 2, closed: 1, reads: 3 });
    // The next lock closes the new connection as well.
    lock();
    await settle();
    expect(count).toEqual({ opened: 2, closed: 2, reads: 3 });
    end();
  }));

test('a read that waited through a lock stays closed after the unlock', () =>
  withAnswerReads(async ({ count, names }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    const running = await stalled(names, signal);
    const waiting = names(signal);
    lock();
    unlock();
    // This one starts after the unlock, so its caller has checked the device.
    const later = names(signal);
    running.release();
    await running.rows;
    await expect(waiting).rejects.toThrow(unavailable);
    expect(await later).toEqual(['a', 'b']);
    expect(count).toEqual({ opened: 2, closed: 1, reads: 2 });
    end();
    await settle();
    expect(count.closed).toBe(2);
    expect(losses.size).toBe(0);
  }));

test('a lock between the check of the device and the opening is not missed', () =>
  withAnswerReads(async ({ count, read }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    const late = read(signal, async (open) => {
      lock();
      open();
    });
    await expect(late).rejects.toThrow(unavailable);
    expect(count.opened).toBe(0);
    expect(losses.size).toBe(0);
    end();
  }));

test.each(['ends', 'is stopped'])(
  'a waiting read goes on by itself at once when the answer %s',
  (how) =>
    withAnswerReads(async ({ count, names }) => {
      const answer = new AbortController();
      const end = beginOverviewAnswerReads(answer.signal);
      const stop = () => (how === 'ends' ? end() : answer.abort());
      const running = await stalled(names, answer.signal);
      const waiting = names(answer.signal);
      stop();
      expect(await waiting).toEqual(['a', 'b']);
      // The running read keeps the connection of the answer until it is done.
      expect(count).toEqual({ opened: 2, closed: 1, reads: 2 });
      running.release();
      await running.rows;
      await settle();
      expect(count.closed).toBe(2);

      // While the device is locked it opens no connection of its own either.
      const next = new AbortController();
      const endNext = beginOverviewAnswerReads(next.signal);
      const locked = await stalled(names, next.signal);
      const refusedRead = names(next.signal);
      lock();
      endNext();
      await expect(refusedRead).rejects.toThrow(unavailable);
      locked.release();
      await locked.rows;
      await settle();
      expect(count).toEqual({ opened: 3, closed: 3, reads: 3 });
      expect(losses.size).toBe(0);
    }),
);

test('work that needs the file alone blocks waiting reads until it ends', () =>
  withAnswerReads(async ({ count, names }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    const running = await stalled(names, signal);
    const waiting = names(signal);
    let open: number | undefined;
    const work = suspendScreenReads(async () => {
      open = count.opened - count.closed;
      expect(count).toEqual({ opened: 1, closed: 1, reads: 1 });
      await settle();
      expect(count).toEqual({ opened: 1, closed: 1, reads: 1 });
    });
    await settle();
    expect(open).toBeUndefined();
    running.release();
    await running.rows;
    await work;
    expect(open).toBe(0);
    expect(await waiting).toEqual(['a', 'b']);
    expect(count).toEqual({ opened: 2, closed: 1, reads: 2 });
    end();
    await settle();
    expect(count).toEqual({ opened: 2, closed: 2, reads: 2 });
  }));

test('a lock or abort during suspended work wakes immediately and opens nothing', () =>
  withAnswerReads(async ({ count, names }) => {
    const answer = new AbortController();
    const end = beginOverviewAnswerReads(answer.signal);
    await names(answer.signal);
    await suspendScreenReads(async () => {
      const blocked = names(answer.signal);
      await settle();
      expect(count).toEqual({ opened: 1, closed: 1, reads: 1 });
      lock();
      await expect(blocked).rejects.toThrow(unavailable);
      expect(count).toEqual({ opened: 1, closed: 1, reads: 1 });
      expect(losses.size).toBe(0);
    });
    unlock();
    await suspendScreenReads(async () => {
      const aborted = names(answer.signal);
      await settle();
      answer.abort();
      await expect(aborted).rejects.toThrow('Overview reads are suspended.');
      expect(count).toEqual({ opened: 1, closed: 1, reads: 1 });
    });
    end();
  }));
