import type { SqlExecutor } from '@orot/storage';
import { readClosedToModelUse } from '../../storage/closedToModelUse';

/** Read a saved answer for a model: null also when the answer, one of its
 * sources or an answer it was built on is closed. The check comes last, so a
 * removal during the read counts. A person opening the same answer uses `read`. */
export function modelReader<T>(
  database: SqlExecutor,
  read: (id: string, signal?: AbortSignal) => Promise<T | null>,
) {
  return async (id: string, signal?: AbortSignal): Promise<T | null> => {
    const saved = await read(id, signal);
    if (!saved || (await readClosedToModelUse(database, [id])).has(id))
      return null;
    return saved;
  };
}

/** What a search leaves out before it compares the words, when a model asks: a
 * match, or a line about a missing result, would tell what a closed answer
 * holds. A person may still find an answer that only models may not read. */
export const closedToReader = async (
  database: SqlExecutor,
  rows: readonly Readonly<Record<string, unknown>>[],
  forModel = false,
): Promise<ReadonlySet<string>> =>
  forModel
    ? readClosedToModelUse(
        database,
        rows.map(row => String(row.id)),
      )
    : new Set();
