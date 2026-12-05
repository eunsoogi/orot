import type { SqlExecutor, SqlValue } from '@orot/storage';
import type { RemovedRowFacts } from '../storage/localDataClearEvents';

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
const capture = 'healthkit_deleted_rows_v2';
const columns =
  'kind, id, phase, effective_at, started_at, ended_at, concept, observation_kind, numeric';

function compact(entries: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(entries).filter(([, value]) => value !== undefined),
  ) as RemovedRowFacts;
}

const text = (value: unknown) =>
  typeof value === 'string' ? value : undefined;
const present = (value: unknown) =>
  value === null || value === undefined ? undefined : String(value);

/** The period facts of a stored record, as `healthPeriodDeletionGuards`
 * reads them from its row: no values or provenance. */
export function rowFacts(kind: string, record: unknown): RemovedRowFacts {
  const row = (record ?? {}) as Record<string, unknown> & {
    value?: { kind?: unknown; amount?: unknown; unit?: unknown };
  };
  return compact({
    kind,
    effectiveAt: text(row.effectiveAt),
    startedAt: text(row.startedAt),
    endedAt: text(row.endedAt),
    concept: text(row.concept),
    observationKind: present(row.observationKind),
    numeric:
      row.value?.kind === 'quantity' &&
      typeof row.value.amount === 'number' &&
      typeof row.value.unit === 'string',
  });
}

function sqlFacts(row: string) {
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

/** Connection-scoped delete triggers that record, only while a commit has
 * armed them (an `armed` row), the period facts of each health row it
 * deletes. Installed once per connection (7 statements); the last trigger
 * marks a complete installation. */
async function install(sql: SqlExecutor) {
  const last = `${capture}_symptom_entries`;
  const ready = await sql.execute(
    'SELECT 1 FROM sqlite_temp_schema WHERE type = ? AND name = ?',
    ['trigger', last],
  );
  if (ready.rows.length) return;
  await sql.execute(
    `CREATE TEMP TABLE IF NOT EXISTS ${capture} (seq INTEGER PRIMARY KEY, ${columns})`,
  );
  const when = `EXISTS (SELECT 1 FROM ${capture} WHERE phase = 'armed')`;
  for (const [table, kind] of Object.entries(tables))
    await sql.execute(
      `CREATE TEMP TRIGGER IF NOT EXISTS ${capture}_${table} AFTER DELETE ON main.${table} WHEN ${when} BEGIN INSERT INTO ${capture} (${columns}) VALUES ('${kind}', OLD.id, 'old', ${sqlFacts('OLD')}); END`,
    );
}

function read(row: Record<string, SqlValue>) {
  return compact({
    kind: String(row.kind),
    effectiveAt: text(row.effective_at),
    startedAt: text(row.started_at),
    endedAt: text(row.ended_at),
    concept: text(row.concept),
    observationKind: present(row.observation_kind),
    numeric: Number(row.numeric) === 1,
  });
}

/** Capture of deleted rows that the commit did not read first, for one
 * write transaction. `arm` runs before the first such delete (nothing runs
 * for commits without one: 4 statements once installed); `collect` returns
 * their facts by ID and empties the capture. A rollback discards it too. */
export function createDeletedRowCapture(sql: SqlExecutor) {
  let armed: Promise<void> | undefined;
  return {
    arm() {
      armed ??= install(sql).then(async () => {
        await sql.execute(`INSERT INTO ${capture} (phase) VALUES ('armed')`);
      });
      return armed;
    },
    async collect() {
      const deleted = new Map<string, RemovedRowFacts>();
      if (!armed) return deleted;
      await armed;
      const rows = (
        await sql.execute(
          `SELECT ${columns} FROM ${capture} WHERE phase <> 'armed' ORDER BY seq`,
        )
      ).rows;
      await sql.execute(`DELETE FROM ${capture}`);
      for (const row of rows)
        if (!deleted.has(String(row.id)))
          deleted.set(String(row.id), read(row));
      return deleted;
    },
  };
}
