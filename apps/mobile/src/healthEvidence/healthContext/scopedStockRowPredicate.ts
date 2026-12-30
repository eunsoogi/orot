import type { RecordKind, SqlValue } from '@orot/storage';
import {
  scopedRowPredicate,
  type ScopedMutationScalar,
} from './scopedMutationSql';

/** The stock query is evaluated on the exact OLD/NEW physical row. Only the
 * target record's own current admission is omitted for marker-event potential.
 * Other joined records keep the original current, time and cutoff authority. */
export function scopedStockRowPredicate(input: {
  table: string;
  recordKind: RecordKind;
  parameters: readonly SqlValue[];
  sql: string;
  current: string;
}) {
  const { table, recordKind, parameters, sql, current } = input;
  if (
    !sql.includes(current) ||
    !parameters.every(
      (value): value is ScopedMutationScalar =>
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value)),
    )
  )
    throw new Error('Incomplete stock mutation selection.');
  return scopedRowPredicate({
    table,
    recordKind,
    parameters,
    query(rowSource, includeCurrent) {
      const selection = includeCurrent ? sql : sql.replaceAll(current, '1');
      return (
        'WITH ' +
        table +
        ' AS (SELECT * FROM ' +
        rowSource +
        ') SELECT 1 FROM (' +
        selection +
        ')'
      );
    },
  });
}
