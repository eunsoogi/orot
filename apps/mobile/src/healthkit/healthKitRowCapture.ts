import type { SqlExecutor, SqlValue } from '@orot/storage';
import type {
  RemovedRecord,
  RemovedRowFacts,
} from '../storage/localDataClearEvents';

const tables: Readonly<Record<string, string>> = {
  health_observations: 'health_observation',
  medication_definitions: 'medication_definition',
  medication_assertions: 'medication_assertion',
  dose_events: 'dose_event',
  symptom_entries: 'symptom_entry',
};
/** Record kinds that a health period aggregate can count. */
export const periodRowKinds: ReadonlySet<string> = new Set(
  Object.values(tables),
);
const capture = 'healthkit_removed_rows_v1';

function facts(row: string) {
  const json = (path: string) => `json_extract(${row}.payload_json, '${path}')`;
  return [
    `${row}.effective_at`,
    json('$.startedAt'),
    json('$.endedAt'),
    json('$.concept'),
    json('$.observationKind'),
    `${json('$.value.kind')} = 'quantity' AND json_type(${row}.payload_json, '$.value.amount') IN ('integer', 'real') AND json_type(${row}.payload_json, '$.value.unit') = 'text'`,
  ].join(', ');
}

const columns =
  'kind, id, phase, effective_at, started_at, ended_at, concept, observation_kind, numeric';

/** Connection-scoped triggers that record, only while a HealthKit commit has
 * armed them (an `armed` row), the period facts of each health row that the
 * commit deletes or edits. Nothing is read per row. Installed once per
 * connection; the last trigger marks a complete installation. */
async function install(sql: SqlExecutor) {
  const last = `${capture}_symptom_entries_edited`;
  const ready = await sql.execute(
    'SELECT 1 FROM sqlite_temp_schema WHERE type = ? AND name = ?',
    ['trigger', last],
  );
  if (ready.rows.length) return;
  await sql.execute(
    `CREATE TEMP TABLE IF NOT EXISTS ${capture} (seq INTEGER PRIMARY KEY, ${columns})`,
  );
  const when = `EXISTS (SELECT 1 FROM ${capture} WHERE phase = 'armed')`;
  for (const [table, kind] of Object.entries(tables)) {
    const insert = (row: string, phase: string) =>
      `INSERT INTO ${capture} (${columns}) VALUES ('${kind}', OLD.id, '${phase}', ${facts(row)});`;
    await sql.execute(
      `CREATE TEMP TRIGGER IF NOT EXISTS ${capture}_${table}_deleted AFTER DELETE ON main.${table} WHEN ${when} BEGIN ${insert('OLD', 'old')} END`,
    );
    await sql.execute(
      `CREATE TEMP TRIGGER IF NOT EXISTS ${capture}_${table}_edited AFTER UPDATE ON main.${table} WHEN ${when} AND (OLD.effective_at IS NOT NEW.effective_at OR OLD.payload_json IS NOT NEW.payload_json) BEGIN ${insert('OLD', 'old')} ${insert('NEW', 'new')} END`,
    );
  }
}

const text = (value: SqlValue | undefined) =>
  typeof value === 'string' ? value : undefined;

function read(row: Record<string, SqlValue>): RemovedRowFacts {
  const entries = {
    kind: String(row.kind),
    effectiveAt: text(row.effective_at),
    startedAt: text(row.started_at),
    endedAt: text(row.ended_at),
    concept: text(row.concept),
    observationKind:
      row.observation_kind === null || row.observation_kind === undefined
        ? undefined
        : String(row.observation_kind),
    numeric: Number(row.numeric) === 1,
  };
  return Object.fromEntries(
    Object.entries(entries).filter(([, value]) => value !== undefined),
  ) as RemovedRowFacts;
}

const same = (a: RemovedRowFacts, b: RemovedRowFacts) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Capture for one write transaction. `arm` runs before the commit first
 * deletes or edits a health row (nothing runs for other commits); `collect`
 * returns, per ID, the deleted row or the replaced version of an edited row
 * whose period facts changed, and empties the capture.
 * Edits that keep every period fact are not removals. A rollback also
 * discards the capture rows. */
export function createRemovedRowCapture(sql: SqlExecutor) {
  let armed: Promise<void> | undefined;
  return {
    arm() {
      armed ??= install(sql).then(async () => {
        await sql.execute(`INSERT INTO ${capture} (phase) VALUES ('armed')`);
      });
      return armed;
    },
    async collect() {
      const removed = new Map<string, RemovedRecord>();
      if (!armed) return removed;
      await armed;
      const rows = (
        await sql.execute(
          `SELECT ${columns} FROM ${capture} WHERE phase <> 'armed' ORDER BY seq`,
        )
      ).rows;
      await sql.execute(`DELETE FROM ${capture}`);
      const edited = new Map<string, RemovedRowFacts>();
      for (const row of rows) {
        const id = String(row.id);
        const current = read(row);
        if (row.phase === 'new') {
          edited.set(id, current);
          continue;
        }
        // The first captured version is what the row recorded before the commit.
        if (!removed.has(id)) removed.set(id, current);
        edited.delete(id);
      }
      for (const [id, next] of edited) {
        const before = removed.get(id)!;
        if (same(before, next)) removed.delete(id);
        else removed.set(id, { ...before, next });
      }
      return removed;
    },
  };
}
