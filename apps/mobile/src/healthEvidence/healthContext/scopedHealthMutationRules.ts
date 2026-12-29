import { scopedIndependentRagIndexTables } from '../../storage/scopedRagIndexRules';
import { composeScopedMutationRules } from './scopedMutationSql';
import {
  scopedStockAdditionalMutationRules,
  scopedIndependentConversationMetadataTables,
} from './scopedStockAdditionalMutationRules';
import { scopedRecordMarkerPredicates } from './scopedRecordMarkerPredicates';
import { scopedHealthMutationPredicates } from './scopedHealthMutationPredicates';
import type {
  HealthContextDay,
  HealthContextTopic,
  HealthContextWindow,
} from './types';
import type { SqlExecutor } from '@orot/storage';

/** Exact tables that do not supply a scoped health-period record. Their
 * ordinary stock trigger side effects still pass through relevant row guards
 * and global mutation accounting. Unknown tables are not silently ignored. */
const unrelated = [
  'health_quantity_days',
  'health_quantity_day_totals',
  'health_quantity_day_heart',
  'healthkit_sync_checkpoints',
  'typed_deletion_write_context',
  // This is the exact Conversation tool-call retirement tuple, never a raw
  // health source selector. The original tool registration and retained
  // source owners still enforce its tombstone separately.
  'conversation_tool_removed_calls',
  // Actual retained raw-health writer metadata. Its own exact session, request,
  // lineage and artifact authority is still checked by the same native writer.
  'conversation_artifacts',
  // The actual artifact INSERT's canonical title projection (not raw health).
  'conversation_artifact_titles',
  'conversation_visit_result_digests',
  // Actual post-save carried-source queue, notification claim and History
  // index writes do not supply raw health-period records. Their respective
  // summary, notification and History owners still enforce their own fences.
  'carried_summary_sources',
  'reply_notification_claims',
  'conversation_session_list',
  'conversation_session_list_total',
  'conversation_artifact_periods',
  'conversation_artifact_sources',
  'conversation_requests',
  'conversation_completions',
  'appointments',
  'encounters',
  'source_records',
  'evidence_spans',
  'transcript_segments',
  'visit_questions',
  'visit_question_records',
  'visit_briefs',
  'manual_history_entries',
  'agent_memory_records',
  'saved_period_record_marks',
  'legacy_symptom_deletion_pending',
  'symptom_summary_runs',
  'symptom_summary_sources',
  'symptom_summary_periods',
  'standalone_summary_body_receipts',
  'daily_report_revisions',
  'daily_report_heads',
  'daily_report_pending',
  'daily_report_pending_sources',
  'daily_report_pending_publication',
  'visit_question_revisions',
  'visit_question_periods',
  'visit_period_policy',
  'official_visit_period_policy',
  'memory_parent_quarantine',
  'memory_period_attestation',
  'saved_memory_periods',
  'research_artifacts',
  'research_artifact_sources',
  'research_artifact_periods',
  'research_artifact_invalid',
  'research_artifact_affected',
  'summary_period_policy',
  'research_period_policy',
] as const;
const healthTables = [
  'health_observations',
  'medication_definitions',
  'medication_assertions',
  'dose_events',
  'symptom_entries',
  'legacy_symptom_deleted',
] as const;
const markerTables = [
  'source_deletion_tombstones',
  'agent_memory_removed_sources',
  'typed_deletion_markers',
  'transcript_artifact_staleness',
] as const;

export async function scopedHealthMutationRules(
  tx: SqlExecutor,
  topics: readonly HealthContextTopic[],
  window: HealthContextWindow,
  days: readonly HealthContextDay[],
) {
  const groups = topics.map(topic =>
    scopedHealthMutationPredicates(topic, window, days),
  );
  if (!groups.length || groups.some(group => !group.length)) return;
  const rows = groups.flat();
  const markers = scopedRecordMarkerPredicates(rows);
  const all = [...rows, ...markers];
  const relevant = composeScopedMutationRules(all);
  const extra = await scopedStockAdditionalMutationRules(
    tx,
    relevant,
    [
      ...unrelated,
      ...healthTables,
      ...markerTables,
      ...scopedIndependentConversationMetadataTables,
      // These raw cohort readers never consume the derived retrieval index; the
      // selected supplemental result has its own separate exact source receipt.
      ...scopedIndependentRagIndexTables,
    ],
    true,
  );
  return extra ? [...relevant, ...extra] : undefined;
}
