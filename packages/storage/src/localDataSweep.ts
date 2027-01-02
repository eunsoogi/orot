import type { SqlExecutor } from './sql';

/** Says a deletion of all local data committed but has files or free pages
 * left to finish. It outlives the sweep that commits it. */
export const LOCAL_DATA_CLEAR_CHECKPOINT = 'local-data-clear:unfinished';
/** Present while the Calendar import is off. iOS keeps the permission itself. */
export const CALENDAR_IMPORT_OFF_CHECKPOINT = 'calendar:import-off';

/** Tables that hold a setting or a consent, never the person's content. */
export const keptLocalTables: ReadonlySet<string> = new Set([
  'assistant_appearance',
  'authored_note_memory_enrollment',
  'authored_routine_memory_enrollment',
  'conversation_memory_switch',
  'daily_report_automatic_memory',
  'inference_consent_receipts',
  'meal_menu_auto_analysis',
  'meal_record_sharing',
  'ordinary_conversation_memory_enrollment',
  'settings_inference_grants',
  'settings_joint_activation_receipts',
  'settings_voice_pair_selection',
  'unified_consent_choices',
  'visit_questions_link_memory_enrollment',
]);

/** The checkpoint table also stores import progress, so only these rows stay:
 * the chosen Home widgets, the finished introductions, the import that is off and the marker above. */
export const keptLocalCheckpoints: readonly string[] = [
  'home:metric-selection:v1',
  'home:widget-selection:v1',
  'onboarding:record-sync',
  'onboarding:calendar-sync',
  CALENDAR_IMPORT_OFF_CHECKPOINT,
  LOCAL_DATA_CLEAR_CHECKPOINT,
];

/** One-row tables that code expects to exist. A counter restarts at a random
 * number: nothing says how much was stored, and work that read the old number
 * still finds that it changed. */
export const restartedLocalTables: Readonly<Record<string, string>> = {
  agent_memory_recent_tap_sequence_v1: 'value = @',
  calendar_classification_generation: 'generation = @',
  conversation_artifact_generation: 'generation = @',
  conversation_journal_epoch: 'value = @',
  conversation_session_list_total: 'listed = 0',
  health_context_generation: 'mutations = @, deletions = @',
  manual_note_recent_tap_sequence_v1: 'value = @',
  recent_catalog_revision_v1: 'revision = @',
  recent_conversation_catalog_fill_v2: 'after_id = NULL',
  recent_manual_catalog_fill_v1: 'after_id = NULL',
  recent_summary_catalog_fill_v7: 'after_id = NULL',
  recent_summary_catalog_fill_v8: 'after_id = NULL',
  recent_visit_catalog_fill_v1: 'after_id = NULL',
  research_artifact_generation: 'generation = @',
};

const CHECKPOINTS = 'healthkit_sync_checkpoints';
const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
const names = (rows: readonly Record<string, unknown>[]) => rows.map((row) => String(row.name));
const restart = () => String(2 ** 40 + Math.floor(Math.random() * 2 ** 40));

/** Referencing tables come before the table they reference, so deleting a
 * parent row never searches a full child table. */
async function childTablesFirst(transaction: SqlExecutor, tables: readonly string[]) {
  const { rows } = await transaction.execute(
    `SELECT t.name AS child, lower(f."table") AS parent
     FROM main.sqlite_master t, pragma_foreign_key_list(t.name) f WHERE t.type = 'table'`,
  );
  const included = new Set(tables);
  const ordered = new Set<string>();
  const visiting = new Set<string>();
  const visit = (table: string) => {
    if (visiting.has(table) || !included.has(table)) return;
    visiting.add(table);
    for (const { child, parent } of rows) if (parent === table.toLowerCase()) visit(String(child));
    ordered.add(table);
  };
  tables.forEach(visit);
  return [...ordered];
}

/**
 * Empties every table of the open transaction except the settings above. A
 * table this file does not know is emptied, so new content is never left
 * behind. The guards of the emptied tables refuse deletions and record what
 * was deleted; they are taken down for the sweep and put back unchanged.
 */
export async function sweepLocalData(transaction: SqlExecutor): Promise<void> {
  const tables = names(
    (
      await transaction.execute(
        "SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
      )
    ).rows,
  ).filter((table) => !keptLocalTables.has(table));
  const swept = new Set(tables.map((table) => table.toLowerCase()));
  const guards = (
    await transaction.execute(
      "SELECT name, tbl_name, sql FROM main.sqlite_master WHERE type = 'trigger' ORDER BY rowid",
    )
  ).rows.filter((row) => swept.has(String(row.tbl_name).toLowerCase()));
  await transaction.execute('PRAGMA defer_foreign_keys = ON');
  for (const name of names(guards)) await transaction.execute(`DROP TRIGGER main.${quoted(name)}`);
  for (const table of await childTablesFirst(transaction, tables)) {
    const restarted = restartedLocalTables[table];
    if (restarted) {
      await transaction.execute(
        `UPDATE main.${quoted(table)} SET ${restarted.replace(/@/g, restart)}`,
      );
    } else if (table === CHECKPOINTS) {
      await transaction.execute(
        `DELETE FROM main.${CHECKPOINTS} WHERE checkpoint_key NOT IN (${keptLocalCheckpoints.map(() => '?').join(', ')})`,
        [...keptLocalCheckpoints],
      );
    } else {
      await transaction.execute(`DELETE FROM main.${quoted(table)}`);
    }
  }
  // Row-number and statistics tables say how many rows there were.
  const internal = await transaction.execute(
    "SELECT name FROM main.sqlite_master WHERE name IN ('sqlite_sequence', 'sqlite_stat1', 'sqlite_stat4')",
  );
  for (const name of names(internal.rows)) await transaction.execute(`DELETE FROM main.${name}`);
  for (const { sql } of guards) await transaction.execute(String(sql));
}
