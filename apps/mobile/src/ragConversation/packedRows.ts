const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The selected model sees one exact representation of each day; this does not
 * rewrite source content, revisions, argument receipts or citation validation. */
export function dailyColumns(value: unknown, shareTimes = false): unknown {
  if (!Array.isArray(value) || value.length < 2 || !isObject(value[0]))
    return value;
  const keys = Object.keys(value[0]);
  if (
    !keys.length ||
    value.some(
      row =>
        !isObject(row) ||
        JSON.stringify(Object.keys(row)) !== JSON.stringify(keys),
    )
  )
    return value;
  const rows = value as Array<Record<string, unknown>>;
  const shared = Object.fromEntries(
    keys
      .filter(key =>
        rows.every(
          row => JSON.stringify(row[key]) === JSON.stringify(rows[0]![key]),
        ),
      )
      .map(key => [key, rows[0]![key]]),
  );
  // Keep every first/last timestamp, omitting only a duplicate column.
  const sameTime =
    shareTimes &&
    !Object.hasOwn(shared, 'lastAt') &&
    rows.every(
      row => typeof row.firstAt === 'string' && row.firstAt === row.lastAt,
    );
  const columns = keys.filter(
    key => !Object.hasOwn(shared, key) && !(sameTime && key === 'lastAt'),
  );
  return {
    shared,
    ...(sameTime ? { sameColumns: { lastAt: 'firstAt' } } : {}),
    columns,
    rows: rows.map(row => columns.map(key => row[key])),
  };
}

/** One table when it says the same rows with less text. */
export function compactRows(rows: unknown, shareTimes = false): unknown {
  const table = dailyColumns(rows, shareTimes);
  return JSON.stringify(table).length < JSON.stringify(rows).length
    ? table
    : rows;
}
