import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { replaceTriggerDefinition } from './triggerDefinition';

export { healthPeriodDeletionGuards } from './healthPeriodContributorGuards';

/** A removed period version gets an opaque fence; later recomputations use a different version. */
export function healthPeriodDependencyId(
  source: VisitQuestionHealthContextSource,
): string {
  return `health-period-version-${fingerprint(source)}`;
}

/** The primary-key prefix lookup avoids loading every historical raw-source tombstone on each memory recall. */
export async function listInvalidatedHealthPeriods(
  tx: SqlExecutor,
): Promise<string[]> {
  const result = await tx.execute(
    "SELECT source_id FROM agent_memory_removed_sources WHERE source_id GLOB 'health-period-version-*'",
  );
  return result.rows.flatMap(row =>
    typeof row.source_id === 'string' ? [row.source_id] : [],
  );
}

/** Check the actual definition inside every caller-owned setup transaction.
 * Only exact stored SQL can avoid recompilation; missing or old backup guards
 * still upgrade. Never cache schema readiness or normalize trigger bodies. */
export async function replaceHealthPeriodTrigger(tx: SqlExecutor, sql: string) {
  await replaceTriggerDefinition(
    tx,
    sql,
    'Invalid app health-period trigger definition.',
  );
}
