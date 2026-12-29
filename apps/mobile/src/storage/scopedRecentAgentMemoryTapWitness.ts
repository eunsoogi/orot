import type { SqlExecutor } from '@orot/storage';
import {
  recentAgentMemoryTapSequence,
  recentAgentMemoryTapCookie,
  readRecentAgentMemoryTapSchema,
  recentAgentMemoryTapCounterEvents,
} from './recentAgentMemoryTapSchema';
import {
  proveDerivedCounterCatalog,
  type DerivedCounter,
} from './scopedDerivedMutationCounter';
export const agentMemoryTapCounterTable = recentAgentMemoryTapSequence;
export const agentMemoryTapCounterAudit = 'orot_scope_agent_memory_recent_tap';
/** The canonical saved-memory insertion, rewrite and first metadata attestation
 * each own one sequence increment. Direct counter writes remain unproved. */
export async function proveScopedAgentMemoryTap(
  tx: SqlExecutor,
): Promise<DerivedCounter | undefined> {
  const { rows } = await readRecentAgentMemoryTapSchema(tx);
  if (recentAgentMemoryTapCookie(rows) === undefined) return;
  const initial = await tx.execute(
    `SELECT value FROM ${agentMemoryTapCounterTable} WHERE singleton=1 AND typeof(value)='integer' AND value>0`,
  );
  if (
    initial.rows.length !== 1 ||
    !Number.isSafeInteger(initial.rows[0]?.value)
  )
    return;
  const spec: DerivedCounter = {
    table: agentMemoryTapCounterTable,
    audit: agentMemoryTapCounterAudit,
    fields: [{ name: 'value', allowed: [1] }],
    events: recentAgentMemoryTapCounterEvents(),
  };
  return (await proveDerivedCounterCatalog(tx, spec)) ? spec : undefined;
}
