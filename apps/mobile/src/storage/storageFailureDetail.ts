/** Fixed, non-personal labels for a storage failure, so a failure that a
 * person sees on a device can be attributed without logs. The original
 * message can name tables, paths or row values; it never leaves this module.
 * Only a closed SQLite result vocabulary, the error class name and a short
 * one-way digest of the message are returned. */

// SQLite's own result text (sqlite3_errmsg) for the result codes that can
// make a startup fail. Matched by fixed text only; the rest of the message,
// such as a constraint target, is discarded.
const sqliteResults: readonly [RegExp, string][] = [
  [/database is locked/, 'BUSY'],
  [/database table is locked/, 'LOCKED'],
  [/file is not a database/, 'NOTADB'],
  [/database disk image is malformed/, 'CORRUPT'],
  [/disk I\/O error/, 'IOERR'],
  [/readonly database/, 'READONLY'],
  [/unable to open database file/, 'CANTOPEN'],
  [/database or disk is full/, 'FULL'],
  [/constraint failed/, 'CONSTRAINT'],
  [/no such table/, 'NO_TABLE'],
  [/no such column/, 'NO_COLUMN'],
  [/no such (index|trigger)/, 'NO_OBJECT'],
  [/already exists/, 'EXISTS'],
  [/malformed JSON/, 'JSON'],
  [/syntax error/, 'SYNTAX'],
  [/interrupted/, 'INTERRUPT'],
  [/out of memory/, 'NOMEM'],
];

function messageOf(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return undefined;
}

/** A SQLite result label when the failure came from the SQLite driver, the
 * pinned driver's numeric code when only that is known, else undefined. */
export function sqliteFailureLabel(error: unknown): string | undefined {
  const message = messageOf(error);
  if (!message) return undefined;
  for (const [pattern, label] of sqliteResults)
    if (pattern.test(message)) return label;
  const numeric = /SQLite error code: (\d{1,6})\b/.exec(message);
  if (numeric) return `CODE_${numeric[1]}`;
  // A RAISE(ABORT, ...) from an app trigger carries app text only; the
  // digest identifies it. Any other driver failure is still a SQLite one.
  return message.startsWith('[op-sqlite]') ? 'OTHER' : undefined;
}

/** The thrown value's kind: a class name such as `TypeError`, or `string`
 * for the native factory's fixed rejection text. */
export function errorKindLabel(error: unknown): string {
  if (typeof error === 'string') return 'string';
  if (error instanceof Error) {
    const name = error.name;
    return /^[A-Za-z]{1,40}$/.test(name) ? name : 'Error';
  }
  return error === null ? 'null' : typeof error;
}

/** FNV-1a 32-bit digest of the message as 8 hex digits. A developer matches
 * it against the fixed messages in the source; it cannot be reversed into a
 * row value or a path. `none` when the value carries no message. */
export function messageDigestLabel(error: unknown): string {
  const message = messageOf(error);
  if (message === undefined) return 'none';
  let hash = 0x811c9dc5;
  /* eslint-disable no-bitwise -- FNV-1a is defined on unsigned 32-bit words. */
  for (let index = 0; index < message.length; index++) {
    hash ^= message.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  /* eslint-enable no-bitwise */
  return hash.toString(16).padStart(8, '0');
}
