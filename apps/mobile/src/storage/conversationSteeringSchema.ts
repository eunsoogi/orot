import type { SqlExecutor } from '@orot/storage';
import {
  steeringRequestCompletedSql,
  steeringTableSql,
  steeringBindingsSql,
  liveSteeringTableSql,
  steeringReceiptTimesSql,
  steeringReceiptRemovedSql,
  liveSteeringRemovedSql,
  steeringRequestRemovedSql,
  steeringEpochChangedSql,
} from './conversationWorkflowCatalogSql';
import { replaceTriggerDefinition } from './triggerDefinition';
import { cachedSchemaInstaller } from './schemaCookieReuse';

const steeringCompletedTrigger = steeringRequestCompletedSql;

const normalizeSql = (sql: string) =>
  sql
    .replace(/\bIF\s+NOT\s+EXISTS\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Steering text and bound model payloads share the protected journal's deletion fences. */
export async function installConversationSteering(sql: SqlExecutor) {
  await sql.execute(steeringTableSql);
  await sql.execute(steeringBindingsSql);
  await sql.execute(liveSteeringTableSql);
  // Additive receipt metadata leaves old rows and positional legacy inserts intact.
  // Old receipts have no known observation time and must never be backfilled with now.
  await sql.execute(steeringReceiptTimesSql);
  await sql.execute(steeringReceiptRemovedSql);
  await sql.execute(liveSteeringRemovedSql);
  for (const [table, key] of [
    ['conversation_requests', 'id'],
    ['conversation_workflow_resumes', 'request_id'],
  ])
    await sql.execute(steeringRequestRemovedSql(table, key));
  await sql.execute(steeringEpochChangedSql);
  await replaceTriggerDefinition(sql, steeringCompletedTrigger);
}

export const setupConversationSteering = cachedSchemaInstaller(
  installConversationSteering,
  {
    names: [
      'conversation_steering',
      'conversation_steering_bindings',
      'conversation_live_steering',
      'conversation_steering_receipt_times',
      'steering_receipt_times_removed',
      'live_steering_removed',
      'steering_conversation_requests_removed',
      'steering_conversation_workflow_resumes_removed',
      'steering_epoch_changed',
      'steering_request_completed',
    ],
    verify: definitions =>
      normalizeSql(definitions.get('steering_request_completed') ?? '') ===
      normalizeSql(steeringCompletedTrigger),
  },
);
