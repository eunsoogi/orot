import type { SqlDatabase } from '@orot/storage';
import {
  awaitIndependentReadSettlement,
  independentReadMutation,
} from './protectedReadLease';

/** Another write, such as marking a stopped request, ends an exact read that it
 * overlaps. That says nothing about the row, so the read runs again once the
 * write has settled. A read that nothing overlapped is final. */
export async function readBetweenWrites<T>(
  database: SqlDatabase,
  read: () => Promise<T | undefined>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  while (!signal?.aborted) {
    const before = independentReadMutation(database);
    const result = await read();
    if (
      result !== undefined ||
      (before !== undefined && independentReadMutation(database) === before) ||
      !(await awaitIndependentReadSettlement(database, undefined, signal))
    )
      return result;
  }
  return undefined;
}
