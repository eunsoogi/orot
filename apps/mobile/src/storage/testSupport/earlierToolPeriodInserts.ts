import type { SqlDatabase } from '@orot/storage';
import { healthPeriodDeletionGuards } from '../healthPeriodDependencies';
import { healthPeriodTriggerNames } from '../triggerDefinition';

export const toolPeriodInserts = healthPeriodTriggerNames('tool_period_', [
  '_insert',
]);

/** Gives the open database what an earlier build installed: triggers that erase
 * a saved call when a record is added to the period of its lookup. */
export async function installEarlierToolPeriodInserts(db: SqlDatabase) {
  for (const [table, guard] of Object.entries(healthPeriodDeletionGuards()))
    await db.execute(
      `CREATE TRIGGER tool_period_${table}_insert AFTER INSERT ON ${table} WHEN EXISTS (SELECT 1 FROM conversation_tool_periods LIMIT 1) BEGIN DELETE FROM conversation_tool_events WHERE EXISTS (SELECT 1 FROM conversation_tool_periods p WHERE p.session_id = conversation_tool_events.session_id AND p.run_id = conversation_tool_events.run_id AND p.call_id = conversation_tool_events.call_id AND (${guard.replaceAll('OLD.', 'NEW.')})); END`,
    );
}

export async function installedToolPeriodInserts(db: SqlDatabase) {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'tool_period_*_insert' AND name NOT GLOB 'tool_period_stale_*' ORDER BY name",
  );
  return rows.map(row => String(row.name));
}
