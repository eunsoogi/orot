import {
  scopedCanonicalWriterTables,
  proveScopedCanonicalWriterTable,
} from '../../storage/scopedCanonicalWriterRows';
import { proveConversationPreviewMetadataSchema } from '../../storage/conversationPreviewSchema';
import type { SqlExecutor } from '@orot/storage';
import {
  isRagRemovalFence,
  isScopedRagIndexTable,
  provedScopedRagIndexTables,
} from '../../storage/scopedRagIndexRules';
import type { ScopedMutationRule } from '../../storage/scopedRecordMutationWitness';

/** Exact stock metadata writers independently exercised by the canonical
 * tool terminal/reading-position witness controls. A feature may declare
 * these only when its actual source query is independent of their contents;
 * provider/tool/consent authority remains with the existing separate owner. */
export const scopedIndependentConversationMetadataTables = [
  'conversation_tool_events',
  'conversation_tool_lineage',
  'conversation_tool_dependencies',
  'conversation_tool_periods',
  'tool_period_policy',
  'conversation_session_list_pending',
  'conversation_reading_positions',
  // The canonical operation owner (not the source reader) validates these
  // exact journal and checkpoint writes, including irreversible erasure of
  // a private replay prefix. They never supply a raw report fact. Keep
  // their actual native row events in the audit; don't exempt the epoch.
  'conversation_request_previews',
  'conversation_operation_journal',
  'conversation_workflow_resumes',
  'conversation_cold_resumes',
  'conversation_action_recovery',
  'conversation_steering',
  'conversation_steering_bindings',
  'conversation_live_steering',
  'conversation_steering_receipt_times',
  'langgraph_checkpoints',
  'langgraph_checkpoint_writes',
  'langgraph_checkpoint_sources',
] as const;
const tapCounter = {
  table: 'agent_memory_recent_tap_sequence_v1',
  kind: 'agent-memory-recent-tap',
} as const;
const counters = [
  { table: 'health_context_generation', kind: 'health-generation' },
  { table: 'recent_catalog_revision_v1', kind: 'recent-catalog' },
  { table: 'conversation_journal_epoch', kind: 'journal-epoch' },
] as const;

/** One shared stock schema census. Required source dependencies must be
 * present; known unrelated tables only get explicit audited rules if
 * actually installed. All three canonical derived counters must be present
 * for stock activation; a partial/legacy owner retains its old strict fence.
 * Derived counters are never marked irrelevant.
 * Unknown storage/control tables remain fail-closed; execution owner
 * tables still use their separate journal and checkpoint contracts. */
export async function scopedStockAdditionalMutationRules(
  tx: SqlExecutor,
  relevant: readonly ScopedMutationRule[],
  independent: readonly string[],
  rawCohort?: true,
): Promise<readonly ScopedMutationRule[] | undefined> {
  const watched = new Set(relevant.map(rule => rule.table));
  if (
    watched.size !== relevant.length ||
    counters.some(counter => watched.has(counter.table)) ||
    relevant.some(
      rule => rule.kind === 'irrelevant' && isRagRemovalFence(rule.table),
    )
  )
    return;
  const counterNames = new Set<string>(
    [...counters, tapCounter].map(counter => counter.table),
  );
  const writerTables = rawCohort
    ? scopedCanonicalWriterTables.filter(table => !watched.has(table))
    : [];
  const unrelated = [...new Set(independent)].filter(
    table =>
      !watched.has(table) &&
      !counterNames.has(table) &&
      !writerTables.some(writer => writer === table) &&
      !isRagRemovalFence(table),
  );
  const candidates = [
    ...watched,
    ...unrelated,
    ...writerTables,
    ...counterNames,
  ];
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN (SELECT value FROM json_each(?))",
    [JSON.stringify(candidates)],
  );
  const present = new Set<string>();
  for (const row of rows) {
    if (
      typeof row.name !== 'string' ||
      !candidates.includes(row.name) ||
      present.has(row.name)
    )
      return;
    present.add(row.name);
  }
  if (
    [...watched].some(table => !present.has(table)) ||
    counters.some(counter => !present.has(counter.table))
  )
    return;
  // The actual preview owner must have its exact maintained schema and
  // lifecycle guards. A same-named foreign table cannot grant scope.
  if (
    unrelated.includes('conversation_request_previews') &&
    present.has('conversation_request_previews') &&
    !(await proveConversationPreviewMetadataSchema(tx))
  )
    return;
  const declaredRag = relevant.filter(
    rule => rule.kind === 'irrelevant' && isScopedRagIndexTable(rule.table),
  );
  const provedRag =
    unrelated.some(isScopedRagIndexTable) || declaredRag.length
      ? await provedScopedRagIndexTables(tx)
      : [];
  if (declaredRag.some(rule => !provedRag.some(name => name === rule.table)))
    return;
  const writerRules: ScopedMutationRule[] = [];
  for (const table of writerTables)
    if (present.has(table)) {
      if (!(await proveScopedCanonicalWriterTable(tx, table))) return;
      writerRules.push({ table, kind: 'canonical-writer' });
    }
  return [
    ...writerRules,
    ...unrelated
      .filter(
        table =>
          present.has(table) &&
          (!isScopedRagIndexTable(table) ||
            provedRag.some(name => name === table)),
      )
      .map(table => ({ table, kind: 'irrelevant' as const })),
    ...counters,
    ...(present.has(tapCounter.table) ? [tapCounter] : []),
  ];
}
