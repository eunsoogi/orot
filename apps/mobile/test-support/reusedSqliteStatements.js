const { DatabaseSync } = require('node:sqlite');

/** The driver's own function, to notice a test that watches or replaces it. */
const driverPrepare = DatabaseSync.prototype.prepare;

/**
 * Statements kept per connection. A kept write also holds the program of every
 * trigger on its table, which takes long to prepare again. The tests measured
 * run up to 227 different texts on one connection, so with 256 none of them is
 * prepared twice. With 64 a sweep prepared most of its writes again and needed
 * more memory, because Node frees the statements late.
 */
const keptStatements = 256;

/**
 * SQLite ends a positional parameter at the last digit, if any. At a token
 * boundary a BOM is whitespace; inside an identifier it is a name character.
 * Keep it there so a following dollar sign stays in the name.
 * Named parameters can contain namespace separators and a parenthesized suffix.
 * The whole suffix is part of the name, including any comment markers.
 */
const tokens =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|\?[0-9]*|[:@$#](?:[\w$\x80-\uffff]|::)+(?:\([^)]*\))?|[\w$\x80-\ufefe\uff00-\uffff][\w$\x80-\uffff]*|\S/g;

/**
 * Whether a `*` can stand for all columns. SQLite allows that only after a dot,
 * a comma or one of four words. A product follows a finished operand. Every
 * other place counts as a wildcard, except the one of `count(*)`.
 */
function hasWildcard(sql) {
  if (!sql.includes('*')) return false;
  let before = '';
  let last = '';
  for (const [token] of sql.matchAll(tokens)) {
    if (/^(?:--|\/\*)/.test(token)) continue;
    if (token === '*') {
      const product =
        /[\w$?:@#\x80-\uffff'"`\])]$/.test(last) &&
        !/^(?:SELECT|DISTINCT|ALL|RETURNING)$/i.test(last);
      const count = last === '(' && /^count$/i.test(before);
      if (!product && !count) return true;
    }
    before = last;
    last = token;
  }
  return false;
}

/**
 * Whether a second run of the same statement gives what a new one would.
 * - PRAGMA is left out as a precaution: SQLite documents that some take effect
 *   while they are prepared. No setting tried here gave another result.
 * - A wildcard is left out: after a schema change SQLite renews the statement
 *   during its first step, but Node has counted the result columns before that,
 *   so one read would miss a new column.
 * - Schema and transaction commands are left out: they gain nothing.
 */
function canRunAgain(sql) {
  return (
    /^\s*(?:SELECT|WITH|INSERT|REPLACE|UPDATE|DELETE)\b/i.test(sql) &&
    !hasWildcard(sql)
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
