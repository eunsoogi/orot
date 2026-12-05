import type { SqlExecutor } from '@orot/storage';
import {
  healthPeriodTriggerNames,
  retireTriggerDefinitions,
} from './triggerDefinition';

/** A saved report was valid when it was saved and stays as saved. Adding,
 * editing, moving or deleting a health row that only falls inside a saved
 * report's period (for example a HealthKit sync or its statistics
 * enrichment) changes an aggregate, not the report, so it no longer deletes
 * the report. Directly cited sources keep their own deletion triggers
 * (`conversationRecordGuards`), and a local data clear still removes
 * everything. This removes the period triggers an earlier build installed. */
export async function setupConversationPeriodGuards(tx: SqlExecutor) {
  await retireTriggerDefinitions(tx, [
    ...healthPeriodTriggerNames('conversation_period_added_', ['']),
    ...healthPeriodTriggerNames('conversation_period_changed_', ['']),
    ...healthPeriodTriggerNames('conversation_period_removed_', ['']),
    ...healthPeriodTriggerNames('conversation_period_moved_', ['']),
    ...healthPeriodTriggerNames('conversation_period_stale_', [
      '_insert',
      '_update',
    ]),
  ]);
}
