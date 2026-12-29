/** Reconstruct the immediately prior rows for an actual AFTER event.
 * For INSERT/DELETE, toggle event-key presence in the actual table.
 * For UPDATE, remove NEW and restore OLD. The caller supplies its actual
 * stock affected cohort so we never materialize the whole unrelated table. */
export function scopedPriorEventRows(input: {
  table: string;
  columns: readonly string[];
  keys: readonly string[];
  oldAlias: string;
  newAlias?: string;
  affected(actualAlias: string): string;
}) {
  const { table, columns, keys, oldAlias, newAlias } = input;
  const names = [
    table,
    ...columns,
    ...keys,
    oldAlias,
    ...(newAlias ? [newAlias] : []),
  ];
  if (
    !columns.length ||
    !keys.length ||
    keys.some(key => !columns.includes(key)) ||
    names.some(name => !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name))
  )
    throw new Error('Invalid scoped event relation.');
  const fields = (alias: string) =>
    columns.map(column => alias + '.' + column).join(',');
  const key = (alias: string, event: string) =>
    keys
      .map(column => alias + '.' + column + ' IS ' + event + '.' + column)
      .join(' AND ');
  const current = 'main.' + table;
  const next = newAlias ?? oldAlias;
  const add = newAlias
    ? ''
    : ' WHERE NOT EXISTS (SELECT 1 FROM ' +
      current +
      ' present WHERE ' +
      key('present', oldAlias) +
      ')';
  return (
    'SELECT ' +
    fields('actual') +
    ' FROM ' +
    current +
    ' actual WHERE (' +
    input.affected('actual') +
    ') AND NOT (' +
    key('actual', next) +
    ') UNION ALL SELECT ' +
    fields(oldAlias) +
    add
  );
}
