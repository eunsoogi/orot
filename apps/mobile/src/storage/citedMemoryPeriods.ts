import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestionCreate } from '@orot/domain';
import { healthPeriodDependencyId } from './healthPeriodDependencies';
import { memoryPeriodIds } from './agentMemoryPeriodAttestation';
import { memoryParentAvailable } from './agentMemoryParentQuarantine';
import { decodeAgentMemoryRecord } from './agentMemoryStorageRecords';
import { unusableAgentMemoryIds } from './savedMemorySourceState';

/** The health periods that a question took over from the memories it cites. The
 * question itself proves none of them: only a memory that AI can still use, and
 * that has proof of its own, does. A question holds every source ID of a memory
 * that it cites. */
export async function citedMemoryPeriods(
  tx: SqlExecutor,
  sourceIds: readonly string[],
): Promise<string[]> {
  const { rows: tables } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memory_period_attestation'",
  );
  if (!tables.length) return [];
  const { rows } = await tx.execute(
    'SELECT record_json FROM agent_memory_records WHERE id IN (SELECT memory_id FROM memory_period_attestation)',
  );
  const held = new Set(sourceIds);
  const unusable = await unusableAgentMemoryIds(tx);
  const periods: string[] = [];
  for (const row of rows) {
    const record = decodeAgentMemoryRecord(row.record_json);
    const { sourceIds: own } = record.meta.provenance as {
      readonly sourceIds: readonly string[];
    };
    if (
      own.every(id => held.has(id)) &&
      !unusable.has(record.id) &&
      (await memoryParentAvailable(tx, record))
    )
      periods.push(...memoryPeriodIds(record));
  }
  return periods;
}

/** Earlier questions may retain only the provenance of a cited memory. A
 * directly captured period is governed by the question's own evidence; an
 * inherited one still needs the available, attested memory that the writer
 * requires. A missing proof excludes only that question from a new review. */
export async function inheritedVisitMemoryPeriodsAvailable(
  tx: SqlExecutor,
  question: VisitQuestionCreate,
) {
  const { sourceRecordIds } = question.provenance;
  const direct = new Set(
    (question.healthContextSources ?? []).map(healthPeriodDependencyId),
  );
  const inherited = memoryPeriodIds({
    meta: { provenance: { sourceIds: sourceRecordIds } },
  }).filter(id => !direct.has(id));
  if (!inherited.length) return true;
  const proved = new Set(await citedMemoryPeriods(tx, sourceRecordIds));
  return inherited.every(id => proved.has(id));
}
