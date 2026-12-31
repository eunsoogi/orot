const { DatabaseSync } = require('node:sqlite');

/** The driver's own function, to notice a test that watches or replaces it. */
const driverPrepare = DatabaseSync.prototype.prepare;

/**
 * Statements kept per connection. A kept write also holds the program of every
 * trigger on its table. With 16 the marks of saved sources needed twice the
 * memory and a quarter more time than with 64; 256 was not faster anywhere.
 * Wildcard reads have as many places of their own: a test that reads every
 * table once would push out the writes, which take much longer to prepare.
 */
const keptStatements = 64;

/** Whether the text can hold a wildcard. `count(*)` always has one column. */
const hasWildcard = sql =>
  sql.includes('*') && sql.replace(/\bcount\(\s*\*\s*\)/gi, '').includes('*');

/**
 * Whether a second run of the same statement gives what a new one would.
 * - PRAGMA is left out as a precaution: SQLite documents that some take effect
 *   while they are prepared. No setting tried here gave another result.
 * - A write that returns a wildcard is left out: `readAgainIfRenewed` would
 *   write twice.
 * - Schema and transaction commands are left out: they gain nothing.
 */
function canRunAgain(sql) {
  return (
    /^\s*(?:SELECT|WITH|INSERT|REPLACE|UPDATE|DELETE)\b/i.test(sql) &&
    !(/\bRETURNING\b/i.test(sql) && hasWildcard(sql))
  );
}

/**
 * After a schema change SQLite renews a statement during its first step, but
 * Node has counted the result columns before that. So a wildcard read would
 * miss a new column or fail on a dropped one. The version of the schema finds
 * most changes before the read. It does not show a change of temporary tables,
 * and a rolled back change frees its number for another one. After those the
 * count is another one after the read, and the renewed statement reads again.
 */
function readAgainIfRenewed(statement) {
  const { all } = statement;
  let width = statement.columns().length;
  const renewed = () => {
    const before = width;
    width = statement.columns().length;
    return width !== before;
  };
  statement.all = (...values) => {
    try {
      const rows = all.apply(statement, values);
      if (!renewed()) return rows;
    } catch (error) {
      // Node's own error for a dropped column. Any other error is a failed read.
      if (error.code !== 'ERR_INVALID_STATE' || !renewed()) throw error;
    }
    return all.apply(statement, values);
  };
}

/** See `reusedSqliteStatements.d.ts`. */
function reuseStatements(connection, limit = keptStatements) {
  const plain = new Map();
  const wildcards = new Map();
  let version;
  /** The number that SQLite raises in the file with each schema change. */
  const schemaVersion = () => {
    version ??= connection.prepare('PRAGMA schema_version');
    return version.get().schema_version;
  };
  return sql => {
    // A watched prepare must see every call, and a closed connection must
    // report itself instead of its finalized statement.
    if (connection.prepare !== driverPrepare || !connection.isOpen)
      return connection.prepare(sql);
    const kept = hasWildcard(sql) ? wildcards : plain;
    const schema = kept === wildcards && schemaVersion();
    let entry = kept.get(sql);
    kept.delete(sql);
    if (entry?.schema === schema) {
      if (kept === wildcards && !Object.hasOwn(entry.statement, 'all'))
        readAgainIfRenewed(entry.statement);
    } else {
      entry = { statement: connection.prepare(sql), schema };
      if (!canRunAgain(sql)) return entry.statement;
    }
    // Map keeps insertion order, so the first entry is the least recently used.
    kept.set(sql, entry);
    if (kept.size > limit) kept.delete(kept.keys().next().value);
    return entry.statement;
  };
}

module.exports = { keptStatements, reuseStatements };
