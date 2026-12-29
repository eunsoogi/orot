import type { SqlDatabase } from '@orot/storage';

/** Tables that hold a record, a photo or a meal of the paused report. */
export const reportSources = {
  records: /\bFROM health_observations\b/u,
  photos: /\bFROM conversation_direct_photo_replies\b/u,
  meals: /\bFROM meal_entries\b/u,
};

/** Counts the reads of these tables on the native connection, below every
 * guard, and can make them fail. */
export function observeReportReads(
  native: SqlDatabase,
  fails?: (sql: string) => boolean,
) {
  const reads: string[] = [];
  const watch =
    (run: SqlDatabase['execute']): SqlDatabase['execute'] =>
    async (sql, params) => {
      if (Object.values(reportSources).some(table => table.test(sql)))
        reads.push(sql);
      if (fails?.(sql)) throw new Error('Synthetic storage failure.');
      return run(sql, params);
    };
  const { execute, transaction } = native;
  Object.assign(native, {
    execute: watch(execute.bind(native)),
    transaction: ((work, ...rest) =>
      transaction.call(
        native,
        tx => work({ ...tx, execute: watch(tx.execute.bind(tx)) }),
        ...rest,
      )) as SqlDatabase['transaction'],
  });
  return {
    reads,
    stop: () => Object.assign(native, { execute, transaction }),
  };
}
