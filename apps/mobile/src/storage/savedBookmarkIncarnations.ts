import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';

// Fixed, app-owned reference tables only. Never interpret a route string as a SQL identifier.
export const savedBookmarkTables = {
  daily: ['saved_generated_report_refs', 'artifact_id'],
  health_summary: ['saved_health_summary_refs', 'artifact_id'],
  health_summary_section: ['saved_health_summary_sections', 'id'],
  disease_possibilities: ['saved_disease_possibility_refs', 'summary_id'],
  conversation_disease_possibilities: [
    'saved_conversation_possibility_refs',
    'artifact_id',
  ],
  visit_questions: ['saved_visit_question_refs', 'artifact_id'],
  conversation_answer: ['saved_conversation_answer_refs', 'artifact_id'],
} as const;

export type SavedBookmarkKind = keyof typeof savedBookmarkTables;
export type SavedBookmarkStamp = Readonly<{
  kind: SavedBookmarkKind;
  id: string;
  savedAt: string;
  incarnation: number;
}>;
const kinds = Object.keys(savedBookmarkTables) as SavedBookmarkKind[];
const ledger = 'saved_bookmark_incarnations';
const trigger = (kind: SavedBookmarkKind, event: string) =>
  `saved_bookmark_incarnation_${kind}_${event.toLowerCase()}`;
const events = ['INSERT', 'UPDATE', 'DELETE'] as const;
const increment = (kind: SavedBookmarkKind, id: string) =>
  `INSERT INTO ${ledger}(kind,ref_id,incarnation) VALUES ('${kind}',${id},1)
    ON CONFLICT(kind,ref_id) DO UPDATE SET incarnation=incarnation+1;`;

async function guarded(sql: SqlExecutor, kind: SavedBookmarkKind) {
  return (
    (
      await sql.execute(
        "SELECT count(*) AS guards FROM sqlite_master WHERE type='trigger' AND name IN (?,?,?)",
        events.map(event => trigger(kind, event)),
      )
    ).rows[0]?.guards === events.length
  );
}

async function inventory(
  db: SqlExecutor,
  selected: readonly SavedBookmarkKind[],
) {
  const names: string[] = [ledger];
  for (const kind of selected) {
    names.push(
      savedBookmarkTables[kind][0],
      ...events.map(event => trigger(kind, event)),
    );
  }
  const { rows } = await db.execute(
    `SELECT type,name FROM sqlite_master WHERE name IN (${names.map(() => '?').join(',')})`,
    names,
  );
  return new Set(rows.map(row => `${row.type}:${row.name}`));
}

function allGuards(present: ReadonlySet<string>, kind: SavedBookmarkKind) {
  return (
    present.has('table:' + savedBookmarkTables[kind][0]) &&
    events.every(event => present.has('trigger:' + trigger(kind, event)))
  );
}

/** Register only existing reference owners; lazy bookmark writers register within their existing write. */
export async function setupSavedBookmarkIncarnations(
  tx: SqlExecutor,
  only?: SavedBookmarkKind,
) {
  const selected = only ? [only] : kinds;
  const present = await inventory(tx, selected);
  for (const kind of selected) {
    const [table, id] = savedBookmarkTables[kind];
    if (
      !present.has('table:' + table) ||
      (present.has('table:' + ledger) && allGuards(present, kind))
    )
      continue;
    await tx.execute(`CREATE TABLE IF NOT EXISTS ${ledger} (
      kind TEXT NOT NULL, ref_id TEXT NOT NULL,
      incarnation INTEGER NOT NULL CHECK(incarnation > 0),
      PRIMARY KEY(kind,ref_id)
    ) WITHOUT ROWID`);
    present.add('table:' + ledger);
    for (const event of events) {
      const name = trigger(kind, event);
      await tx.execute(`DROP TRIGGER IF EXISTS ${name}`);
      const bump =
        event === 'INSERT'
          ? increment(kind, `NEW.${id}`)
          : event === 'DELETE'
            ? increment(kind, `OLD.${id}`)
            : increment(kind, `OLD.${id}`) + increment(kind, `NEW.${id}`);
      await tx.execute(
        `CREATE TRIGGER ${name} AFTER ${event} ON ${table} BEGIN ${bump} END`,
      );
    }
    // Metadata-only migration or repair; a resealed row cannot inherit a prompt
    // from a prior incarnation. No source body is read or rewritten.
    await tx.execute(
      `INSERT INTO ${ledger}(kind,ref_id,incarnation)
      SELECT ?,${id},1 FROM ${table} WHERE 1
      ON CONFLICT(kind,ref_id) DO UPDATE SET incarnation=incarnation+1`,
      [kind],
    );
  }
}

export async function readSavedBookmarkStamps(database: SqlExecutor) {
  const present = await inventory(database, kinds);
  if (!present.has('table:' + ledger)) return [];
  const available = kinds.filter(kind => allGuards(present, kind));
  if (!available.length) return [];
  const stamps: SavedBookmarkStamp[] = [];
  const queries = available.map(kind => {
    const [table, id] = savedBookmarkTables[kind];
    return `SELECT b.${id} AS id,b.saved_at AS savedAt,i.incarnation,i.kind FROM ${table} b
       JOIN ${ledger} i ON i.kind=? AND i.ref_id=b.${id}`;
  });
  const { rows } = await database.execute(
    queries.join(' UNION ALL '),
    available,
  );
  for (const kind of available) {
    for (const row of rows) {
      if (
        row.kind === kind &&
        typeof row.id === 'string' &&
        typeof row.savedAt === 'string' &&
        typeof row.incarnation === 'number' &&
        Number.isSafeInteger(row.incarnation) &&
        row.incarnation > 0
      )
        stamps.push({
          kind,
          id: row.id,
          savedAt: row.savedAt,
          incarnation: row.incarnation,
        });
    }
  }
  return stamps;
}

type Authority = Readonly<{
  current: () => boolean;
  confirm: () => Promise<boolean>;
  catalogStillCurrent: () => boolean;
}>;

/** One exact saved reference may retire, not its original or any sibling. */
export async function unlinkSavedBookmark(
  database: SqlDatabase,
  stamp: SavedBookmarkStamp,
  authority: Authority,
) {
  if (
    !kinds.includes(stamp.kind) ||
    !Number.isSafeInteger(stamp.incarnation) ||
    stamp.incarnation <= 0 ||
    !protectedDatabaseOwnerIdentity(database) ||
    !authority.current() ||
    !authority.catalogStillCurrent() ||
    !(await authority.confirm()) ||
    !authority.current()
  )
    return false;
  let removed = false;
  const revoked = new Error('Saved bookmark unlink lost its owner.');
  try {
    await database.transaction(async tx => {
      if (
        !authority.current() ||
        !(await authority.confirm()) ||
        !authority.current() ||
        !(await guarded(tx, stamp.kind)) ||
        !authority.catalogStillCurrent() ||
        !authority.current()
      )
        return;
      const [table, id] = savedBookmarkTables[stamp.kind];
      const result = await tx.execute(
        `DELETE FROM ${table} WHERE ${id}=? AND saved_at=?
        AND EXISTS (SELECT 1 FROM ${ledger} WHERE kind=? AND ref_id=? AND incarnation=?)`,
        [stamp.id, stamp.savedAt, stamp.kind, stamp.id, stamp.incarnation],
      );
      if (!authority.current()) throw revoked;
      removed = result.rowsAffected === 1;
    });
  } catch (error) {
    if (error !== revoked) throw error;
    return false;
  }
  if (removed)
    notifyCommittedAgentMemoryVisibility(database, { removed: stamp });
  return removed;
}
