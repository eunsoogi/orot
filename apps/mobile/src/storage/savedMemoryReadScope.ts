import type { SqlExecutor } from '@orot/storage';

export function checkSavedMemoryReadOwner(current?: () => boolean) {
  if (current?.() === false)
    throw new Error('Saved memory read owner retired.');
}

/** Preserve the database facade; guard only the loader's existing statements. */
export function selectedSavedMemoryExecutor(
  executor: SqlExecutor,
  current?: () => boolean,
): SqlExecutor {
  return current
    ? {
        execute: (query, parameters) => {
          checkSavedMemoryReadOwner(current);
          return executor.execute(query, parameters);
        },
      }
    : executor;
}
