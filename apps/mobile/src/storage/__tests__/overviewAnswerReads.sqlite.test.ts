import { gate } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { closeScreenReader } from '../committedScreenRead';
import { beginOverviewAnswerReads } from '../overviewAnswerReads';
import {
  deliverLocks,
  losses,
  withAnswerReads,
} from '../testSupport/overviewAnswerReadsFixture';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('../nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));
beforeEach(deliverLocks);

test('each read of an answer sees what was committed before it', () =>
  withAnswerReads(async ({ database, count, names }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    expect(await names(signal)).toEqual(['a', 'b']);
    await database.execute("UPDATE sample SET name = 'edited' WHERE id = 1");
    expect(await names(signal)).toEqual(['edited', 'b']);
    await database.execute('DELETE FROM sample WHERE id = 2');
    expect(await names(signal)).toEqual(['edited']);
    // A changed schema does not strand the connection either.
    await database.execute('ALTER TABLE sample ADD COLUMN note TEXT');
    expect(await names(signal)).toEqual(['edited']);
    expect(count).toMatchObject({ opened: 1, closed: 0 });
    end();
    await closeScreenReader();
    expect(count).toMatchObject({ opened: 1, closed: 1 });
    expect(losses.size).toBe(0);
  }));

test('an idle connection leaves writers free, and reads at once take turns', () =>
  withAnswerReads(async ({ database, count, names }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    const inside = gate();
    const release = gate();
    const first = names(signal, async () => {
      inside.release();
      await release.reached;
    });
    await inside.reached;
    const second = names(signal);
    release.release();
    expect(await first).toEqual(['a', 'b']);
    expect(await second).toEqual(['a', 'b']);
    await database.transaction(async tx => {
      await tx.execute('DELETE FROM sample');
    });
    expect(await names(signal)).toEqual([]);
    expect(count.opened).toBe(1);
    end();
    await closeScreenReader();
  }));

test('a failed statement ends the connection; a cancelled read does not', () =>
  withAnswerReads(async ({ count, names, read }) => {
    const { signal } = new AbortController();
    const end = beginOverviewAnswerReads(signal);
    const cancelled = new Error('cancelled');
    await expect(
      names(signal, async () => {
        throw cancelled;
      }),
    ).rejects.toBe(cancelled);
    expect(await names(signal)).toEqual(['a', 'b']);
    expect(count).toMatchObject({ opened: 1, closed: 0 });
    await expect(
      read(signal, open =>
        open().transaction(async tx => {
          await tx.execute('SELECT missing FROM sample');
        }),
      ),
    ).rejects.toThrow('missing');
    expect(await names(signal)).toEqual(['a', 'b']);
    expect(count).toMatchObject({ opened: 2, closed: 1 });
    end();
    await closeScreenReader();
  }));
