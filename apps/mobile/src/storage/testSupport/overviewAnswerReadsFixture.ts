import type { SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  countedReadonlyOpen,
  gate,
} from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { createNativeProtectedDataWitness } from '../nativeProtectedData';
import { readForOverviewAnswer } from '../overviewAnswerReads';

/** What to call when the device locks. */
export const losses = new Set<() => void>();
let locked = false;
export function lock() {
  locked = true;
  for (const lose of [...losses]) lose();
}
export function unlock() {
  locked = false;
}
/** Needs `createNativeProtectedDataWitness` mocked by the test file. */
export function deliverLocks() {
  losses.clear();
  unlock();
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    confirmAvailable: async () => !locked,
    subscribeToLoss(onLoss: () => void) {
      losses.add(onLoss);
      return () => losses.delete(onLoss);
    },
  } as never);
}

type Open = Parameters<typeof readForOverviewAnswer>[1]['open'];

/** One file with a writer, and a count of the read-only connections to it. */
export function withAnswerReads(
  run: (context: {
    database: SqlDatabase;
    count: { opened: number; closed: number };
    source: { owner: object; current: boolean; failClose: boolean };
    names(
      signal: AbortSignal | undefined,
      during?: () => Promise<void>,
    ): Promise<unknown[]>;
    read<T>(
      signal: AbortSignal | undefined,
      work: (open: Open) => Promise<T>,
    ): Promise<T>;
  }) => Promise<void>,
) {
  return withMigratedDatabase(
    async ({ database, filename }) => {
      await database.execute('CREATE TABLE sample (id INTEGER, name TEXT)');
      await database.execute("INSERT INTO sample VALUES (1, 'a'), (2, 'b')");
      const { count, open: openCounted } = countedReadonlyOpen(filename);
      const source = { owner: {}, current: true, failClose: false };
      const open: Open = () => {
        const reader = openCounted();
        return {
          ...reader,
          async close() {
            reader.close();
            if (source.failClose) throw new Error('no close receipt');
          },
        };
      };
      const read = <T>(
        signal: AbortSignal | undefined,
        work: (openReader: Open) => Promise<T>,
      ) => {
        const { owner } = source;
        return readForOverviewAnswer(
          signal,
          {
            owner,
            ownerIsCurrent: () => source.current && source.owner === owner,
            open,
          },
          work,
        );
      };
      /** One read as the Overview reader makes it: open, transaction, close. */
      const names = (
        signal: AbortSignal | undefined,
        during?: () => Promise<void>,
      ) =>
        read(signal, async openReader => {
          const reader = openReader();
          let rows: unknown[] = [];
          try {
            await reader.transaction(async tx => {
              const sql = 'SELECT name FROM sample ORDER BY id';
              rows = (await tx.execute(sql)).rows.map(row => row.name);
              await during?.();
              const again = await tx.execute(sql);
              expect(again.rows.map(row => row.name)).toEqual(rows);
            });
          } finally {
            await reader.close();
          }
          return rows;
        });
      await run({ database, count, source, names, read });
    },
    { file: true },
  );
}

export const settle = () => new Promise<void>(resolve => setImmediate(resolve));

/** A read that stays inside its transaction until it is released. */
export async function stalled(
  names: (
    signal: AbortSignal,
    during: () => Promise<void>,
  ) => Promise<unknown[]>,
  signal: AbortSignal,
) {
  const inside = gate();
  const { reached, release } = gate();
  const rows = names(signal, async () => {
    inside.release();
    await reached;
  });
  await inside.reached;
  return { rows, release };
}
