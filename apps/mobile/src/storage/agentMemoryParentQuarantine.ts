import {
  exactAgentMemoryDeletionRevision,
  withdrawnAgentMemoryIds,
} from './agentMemoryDeletionMarkers';
import {
  deletedSymptomIds,
  referencesDeletedSymptom,
} from './agentMemorySymptomQuarantine';
import { directMemoryParentsAvailable } from './agentMemoryDirectParents';
import {
  reviewedMemoryRevision as revision,
  memoryPeriodIds,
  memoryPeriodsAttested,
} from './agentMemoryPeriodAttestation';
import type { SqlExecutor } from '@orot/storage';
import { projectDefaultSavedMemory } from '@orot/agent-memory';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import {
  referencesAnySource,
  decodeAgentMemoryRecord,
} from './agentMemoryStorageRecords';

export type ParentQuarantineSources = {
  ids: Set<string>;
  present: Set<unknown>;
  quarantinedIds: Set<string>;
  marked: Array<Record<string, unknown>>;
};

/** The owning schema installs this at startup. Creating it during a read would
 * move the schema cookie and refuse every saved report that is already listed.
 * A standalone memory adapter without that startup still installs it on use. */
export async function setupMemoryParentQuarantine(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS memory_parent_quarantine(memory_id TEXT NOT NULL, revision TEXT NOT NULL, PRIMARY KEY(memory_id,revision))',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS memory_parent_quarantine_removed AFTER DELETE ON agent_memory_records BEGIN DELETE FROM memory_parent_quarantine WHERE memory_id=OLD.id; END',
  );
}

/** Stop every AI use of this exact memory and keep its row as it is. */
export async function quarantineMemory(
  tx: SqlExecutor,
  record: PersistedMemoryRecord,
) {
  await tx.execute(
    'INSERT OR IGNORE INTO memory_parent_quarantine VALUES (?,?)',
    [record.id, revision(record)],
  );
}

/** Parent policy is separate from deletion: it must hide derived memory without
 * deleting reviewed text or pretending an unavailable parent was recreated. */
export async function memoryParentQuarantineSources(
  tx: SqlExecutor,
): Promise<ParentQuarantineSources> {
  const tables = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('research_period_policy','summary_period_policy','visit_period_policy','memory_parent_quarantine','memory_period_attestation','agent_memory_records','tool_period_policy','conversation_tool_events','conversation_tool_lineage')",
  );
  const present = new Set(tables.rows.map(row => row.name));
  const ids = new Set<string>();
  for (const [table, column, kind, prefix] of [
    [
      'research_period_policy',
      'artifact_id',
      'generated_research',
      'research-',
    ],
    ['summary_period_policy', 'summary_id', 'generated_summary', ''],
  ] as const) {
    if (!present.has(table)) continue;
    const rows = await tx.execute(
      `SELECT ${column} AS id FROM ${table} WHERE status='quarantined'`,
    );
    for (const row of rows.rows)
      ids.add(`generated-artifact:${kind}:${prefix}${row.id}`);
  }
  if (
    present.has('conversation_tool_events') &&
    present.has('conversation_tool_lineage')
  ) {
    const join = present.has('tool_period_policy')
      ? 'LEFT JOIN tool_period_policy p USING(session_id,run_id,call_id)'
      : '';
    const status = present.has('tool_period_policy') ? 'p.status' : 'NULL';
    const rows = await tx.execute(
      `SELECT DISTINCT e.message_id FROM conversation_tool_events e ${join} LEFT JOIN conversation_tool_lineage l USING(session_id,run_id,call_id) WHERE ${status}='quarantined' OR (${status} IS NULL AND EXISTS (SELECT 1 FROM json_each(l.sources_json) source WHERE json_extract(source.value,'$.kind')='health_context_period' AND json_extract(source.value,'$.scope.topic') IN ('measurements','activity')))`,
    );
    for (const row of rows.rows)
      ids.add(`generated-artifact:generated_conversation:${row.message_id}`);
  }
  // Load existing quarantine markers once per scan so row loops avoid N+1 lookups.
  const marked = present.has('memory_parent_quarantine')
    ? (
        await tx.execute(
          'SELECT memory_id,revision FROM memory_parent_quarantine ORDER BY memory_id,revision',
        )
      ).rows
    : [];
  const quarantinedIds = new Set(
    marked.flatMap(row =>
      typeof row.memory_id === 'string' ? [row.memory_id] : [],
    ),
  );
  return { ids, present, quarantinedIds, marked };
}

/** Decisions are bound to the exact memory, never a shared period trust key. */
export async function memoryParentAvailable(
  tx: SqlExecutor,
  record: PersistedMemoryRecord,
  sources?: ParentQuarantineSources,
) {
  const loaded = sources ?? (await memoryParentQuarantineSources(tx));
  const { ids, present, quarantinedIds } = loaded;
  if (quarantinedIds.has(record.id)) return false;
  let opaque = memoryPeriodIds(record).length > 0;
  if (opaque && present.has('memory_period_attestation')) {
    opaque = !(await memoryPeriodsAttested(tx, record));
  }
  if (
    !opaque &&
    !referencesAnySource(record, ids) &&
    (await directMemoryParentsAvailable(tx, record))
  )
    return true;
  await setupMemoryParentQuarantine(tx);
  await quarantineMemory(tx, record);
  present.add('memory_parent_quarantine');
  quarantinedIds.add(record.id);
  return false;
}

/** Include parent-policy changes in the existing live-engine refresh fence. */
export async function memoryParentQuarantineRevision(tx: SqlExecutor) {
  let sources = await memoryParentQuarantineSources(tx);
  if (sources.present.has('agent_memory_records')) {
    const unavailable = await unavailableMemoryMetadata(tx, undefined, sources);
    // Re-read only when a row was unavailable and may have inserted a new marker.
    if (unavailable.length > 0)
      sources = await memoryParentQuarantineSources(tx);
  }
  return JSON.stringify([[...sources.ids].sort(), sources.marked]);
}

type UnavailableMemory = {
  readonly id: string;
  readonly createdAt: number;
  /** The stored text for display, or null when this row cannot be shown. */
  readonly saved: ReturnType<typeof projectDefaultSavedMemory>;
} & (
  | {
      readonly reason: 'unverifiable_parent';
      readonly recovery: 'review_again';
    }
  | { readonly reason: 'source_removed' }
);

/** Every stored memory that AI may not use, with its text for display only. */
export async function unavailableMemoryMetadata(
  tx: SqlExecutor,
  observe?: (id: string, serialized: string) => void,
  sources?: ParentQuarantineSources,
) {
  const rows = await tx.execute(
    'SELECT id, record_json FROM agent_memory_records ORDER BY id',
  );
  const result: UnavailableMemory[] = [];
  const withdrawn = await withdrawnAgentMemoryIds(tx);
  const removedSymptoms = await deletedSymptomIds(tx);
  const retired = new Set(await exactAgentMemoryDeletionRevision(tx));
  const parentSources = sources ?? (await memoryParentQuarantineSources(tx));
  for (const row of rows.rows) {
    if (retired.has(row.id)) continue;
    const record = decodeAgentMemoryRecord(row.record_json);
    // A row under another identity is not the memory that it claims to be.
    const saved =
      row.id === record.id ? projectDefaultSavedMemory(record) : null;
    const sourceRemoved =
      withdrawn.has(record.id) ||
      (saved !== null && referencesDeletedSymptom(record, removedSymptoms));
    if (
      sourceRemoved ||
      !(await memoryParentAvailable(tx, record, parentSources))
    ) {
      if (row.id === record.id && typeof row.record_json === 'string')
        observe?.(record.id, row.record_json);
      result.push({
        id: record.id,
        createdAt: record.createdAt,
        saved,
        ...(sourceRemoved
          ? { reason: 'source_removed' }
          : { reason: 'unverifiable_parent', recovery: 'review_again' }),
      });
    }
  }
  return result;
}

/** Return retained originals for storage-only compaction merging, never for recall. */
export async function quarantinedMemoryRecords(tx: SqlExecutor) {
  const rows = await tx.execute(
    'SELECT id, record_json FROM agent_memory_records ORDER BY id',
  );
  const parentSources = await memoryParentQuarantineSources(tx);
  const result: PersistedMemoryRecord[] = [];
  for (const row of rows.rows) {
    const record = decodeAgentMemoryRecord(row.record_json);
    if (!(await memoryParentAvailable(tx, record, parentSources)))
      result.push(record);
  }
  return result;
}

/** An update cannot evade parent quarantine by stripping all old source IDs. */
export async function assertPriorMemoryAvailable(
  tx: SqlExecutor,
  record: PersistedMemoryRecord,
) {
  const row = (
    await tx.execute(
      'SELECT id, record_json FROM agent_memory_records WHERE id=?',
      [record.id],
    )
  ).rows[0];
  if (
    row &&
    !(await memoryParentAvailable(tx, decodeAgentMemoryRecord(row.record_json)))
  )
    throw new Error('The reviewed memory parent is unavailable.');
}
