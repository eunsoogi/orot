const { DatabaseSync } = require('node:sqlite');

/** The driver's own function, to notice a test that watches or replaces it. */
const driverPrepare = DatabaseSync.prototype.prepare;

/**
 * Statements kept per connection. A kept write also holds the program of every
 * trigger on its table. With 16 the marks of saved sources needed twice the
 * memory and a quarter more time than with 64; 256 was not faster anywhere.
 */
const keptStatements = 64;

/**
 * Whether a second run of the same statement gives what a new one would.
 * - PRAGMA is left out as a precaution: SQLite documents that some take effect
 *   while they are prepared. No setting tried here gave another result.
 * - A wildcard is left out: after a schema change SQLite renews the statement
 *   during its first step, but Node has counted the result columns before that,
 *   so one read would miss a new column. `count(*)` always has one column.
 * - Schema and transaction commands are left out: they gain nothing.
 */
function canRunAgain(sql) {
  return (
    /^\s*(?:SELECT|WITH|INSERT|REPLACE|UPDATE|DELETE)\b/i.test(sql) &&
    !sql.replace(/\bcount\(\s*\*\s*\)/gi, '').includes('*')
  );
}

/** See `reusedSqliteStatements.d.ts`. */
function reuseStatements(connection, limit = keptStatements) {
  const kept = new Map();
  return sql => {
    // A watched prepare must see every call, and a closed connection must
    // report itself instead of its finalized statement.
    if (connection.prepare !== driverPrepare || !connection.isOpen)
      return connection.prepare(sql);
    let statement = kept.get(sql);
    if (statement) kept.delete(sql);
    else {
      statement = connection.prepare(sql);
      if (!canRunAgain(sql)) return statement;
    }
    // Map keeps insertion order, so the first entry is the least recently used.
    kept.set(sql, statement);
    if (kept.size > limit) kept.delete(kept.keys().next().value);
    return statement;
  };
}

module.exports = { keptStatements, reuseStatements };
