import type { SqlExecutor } from '@orot/storage';
import { REDUCED_VISIT_ANSWERS as reduced } from './visitQuestionsTakenOut';

/** Where the two journals of changed answers stood. */
type ChangeMark = Readonly<{ rewritten: number; reduced: number }>;

const counted = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

// A partial archive rewrite invalidates the former root without necessarily
// deleting it or marking each dependent artifact with a deletion tombstone. The
// deletion of some prepared questions is written down at every deletion.
export async function invalidatedSince(
  sql: SqlExecutor | undefined,
): Promise<ChangeMark | undefined>;
export async function invalidatedSince(
  sql: SqlExecutor | undefined,
  mark: ChangeMark,
): Promise<ReadonlySet<string> | undefined>;
export async function invalidatedSince(
  sql: SqlExecutor | undefined,
  mark?: ChangeMark,
): Promise<ChangeMark | ReadonlySet<string> | undefined> {
  if (!sql) return;
  try {
    if (!mark) {
      const { rows } = await sql.execute(
        `SELECT (SELECT COALESCE(MAX(rowid), 0) FROM conversation_invalid_parents) AS rewritten,
          (SELECT COALESCE(MAX(deletion), 0) FROM ${reduced}) AS reduced`,
      );
      const row = rows[0];
      return counted(row?.rewritten) && counted(row.reduced)
        ? { rewritten: row.rewritten, reduced: row.reduced }
        : undefined;
    }
    const { rows } = await sql.execute(
      `SELECT id FROM conversation_invalid_parents WHERE rowid > ?
        UNION SELECT id FROM ${reduced} WHERE deletion > ?`,
      [mark.rewritten, mark.reduced],
    );
    if (rows.some(row => typeof row.id !== 'string')) return;
    return new Set(rows.map(row => String(row.id)));
  } catch {
    // A prior store without the archive schema cannot provide an exact scope.
    return;
  }
}
