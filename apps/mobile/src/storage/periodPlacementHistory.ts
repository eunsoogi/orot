import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';
import { periodRecordImportedThrough } from './periodRecordOwners';

export const periodPlacementHistory = 'health_period_placement_history';
const history = periodPlacementHistory;
export const healthGeneration = 'health_context_generation';
export const mutationAtWrite = `(SELECT mutations + 1 FROM ${healthGeneration} WHERE singleton = 1)`;

/** Keep only the fields that decide period membership. A relocation does not
 * retain the patient's value, words, or any other part of the old record. */
export function periodPlacement(row: string) {
  const at = (path: string) => `${row}.payload_json, '$.${path}'`;
  const same = (path: string) => `json_extract(${at(path)})`;
  return `CASE WHEN ${same('observationKind')} IN ('diagnosis', 'allergy', 'procedure') THEN '{}' ELSE json_object('observationKind', ${same('observationKind')}, 'concept', ${same('concept')},
        'startedAt', ${same('startedAt')}, 'endedAt', ${same('endedAt')},
        'value', json_object('kind', ${same('value.kind')},
          'amount', CASE WHEN json_type(${at('value.amount')}) IN ('integer', 'real') THEN 0 END,
          'unit', CASE json_type(${at('value.unit')}) WHEN 'text' THEN '' END)) END`;
}

/** Keep the lookup key only for rows with recorded placement history. */
export const priorPlacementKey = (table: string, id: string) =>
  `(SELECT record_id FROM ${history} WHERE record_table = ${table} AND record_id = ${id} LIMIT 1)`;

/** The first event after the read gives the placement just before that event.
 * A JSON null denotes an insert: the row did not exist before that event.
 * Without an event, the deletion still has the read-time placement. */
export function wasInPeriod(
  table: string,
  id: string,
  through: string,
  condition: (record: string) => string,
  current: string,
) {
  return `coalesce((SELECT CASE WHEN earlier.payload_json = 'null' THEN 0 ELSE coalesce((${condition('earlier')}), 0) END
    FROM ${history} earlier WHERE earlier.record_table = '${table}'
      AND earlier.record_id = ${id} AND earlier.mutation > p.read_mutation
      AND earlier.mutation <= ${through}
    ORDER BY earlier.mutation LIMIT 1), (${condition(current)}))`;
}

/** Use the original ingestion cutoff of a versioned read. Only legacy reads
 * approximate membership from the last import and a saved timestamp. */
export const periodReadIncluded = (
  row: string,
  cutoff: string,
  legacyCutoff = cutoff,
) =>
  `(CASE WHEN p.read_mutation IS NULL THEN ${periodRecordImportedThrough(row, legacyCutoff)}
    ELSE (${cutoff} IS NULL OR ${localQueryTimestampKeyExpression(`${row}.ingested_at`)} <= ${cutoff})
    END)`;

/** Store insertion and placement metadata without the record's values.
 * Pending reads can survive restarts, so keep the metadata while the row lives. */
export async function installPeriodPlacementHistory(
  tx: SqlExecutor,
  tables: readonly string[],
  deletions: string,
) {
  const schema = await tx.execute(`PRAGMA table_info(${deletions})`);
  if (!schema.rows.some(row => row.name === 'record_id')) {
    await tx.execute(`ALTER TABLE ${deletions} ADD COLUMN record_id TEXT`);
    await tx.execute(`ALTER TABLE ${deletions} ADD COLUMN mutation INTEGER`);
  }
  await tx.execute(`CREATE INDEX IF NOT EXISTS ${deletions}_placement
    ON ${deletions} (record_table, record_id) WHERE record_id IS NOT NULL`);
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${history} (
    record_table TEXT NOT NULL, record_id TEXT NOT NULL, mutation INTEGER NOT NULL,
    effective_at TEXT, ingested_at TEXT, payload_json TEXT NOT NULL,
    PRIMARY KEY (record_table, record_id, mutation)) WITHOUT ROWID`);
  for (const table of tables) {
    // An upsert of an existing ID is an update, not a new record.
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER health_period_placement_inserted_${table} BEFORE INSERT ON ${table}
      WHEN NOT EXISTS (SELECT 1 FROM ${table} WHERE id = NEW.id)
      BEGIN INSERT INTO ${history} VALUES ('${table}', NEW.id, ${mutationAtWrite}, NULL, NULL, 'null'); END`,
    );
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER health_period_placement_changed_${table} BEFORE UPDATE ON ${table}
      WHEN OLD.effective_at IS NOT NEW.effective_at OR OLD.ingested_at IS NOT NEW.ingested_at
        OR ${periodPlacement('OLD')} IS NOT ${periodPlacement('NEW')}
      BEGIN INSERT INTO ${history} VALUES ('${table}', OLD.id, ${mutationAtWrite}, OLD.effective_at,
        OLD.ingested_at, ${periodPlacement('OLD')}); END`,
    );
  }
}

/** Discard only placements no longer needed by a live row or a retained
 * deletion. A reader beyond the deletion window is handled as unknown. */
export const prunePeriodPlacementHistory = (
  deletions: string,
  tables: readonly string[],
) =>
  `DELETE FROM ${history}
    WHERE NOT EXISTS (SELECT 1 FROM ${deletions} d
      WHERE d.record_table = ${history}.record_table AND d.record_id = ${history}.record_id)
    AND (${
      tables
        .map(
          table =>
            `(${history}.record_table = '${table}' AND NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.id = ${history}.record_id))`,
        )
        .join(' OR ') || '0'
    });`;
