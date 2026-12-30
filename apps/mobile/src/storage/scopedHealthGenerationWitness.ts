import type { SqlExecutor } from '@orot/storage';
import { healthGenerationEvents } from '../healthEvidence/healthContext/healthGenerationEvents';
import { provePreinstalledHealthGeneration } from '../healthEvidence/healthContext/preinstalledHealthGeneration';
import { conversationLogicalRemovalEvents } from './conversationLogicalRemoval';
import { dailyPendingGlobalFenceTrigger } from './dailyReportPendingSchema';
import {
  proveDerivedCounterCatalog,
  type DerivedCounter,
} from './scopedDerivedMutationCounter';
export const generationTable = 'health_context_generation';
export const generationAudit = 'orot_scope_generation';
/** Stock generation and logical removal definitions supply actual expected
 * events, never a net counter replacement or an untrusted caller predicate. */
export async function proveScopedGenerationEvents(
  tx: SqlExecutor,
): Promise<DerivedCounter | undefined> {
  if (!(await provePreinstalledHealthGeneration(tx))) return;
  const events = [
    ...healthGenerationEvents,
    ...(await conversationLogicalRemovalEvents(tx)),
  ].map(e => ({ ...e, increments: [1, e.deletions] }));
  const spec: DerivedCounter = {
    table: generationTable,
    audit: generationAudit,
    fields: [
      { name: 'mutations', allowed: [1] },
      { name: 'deletions', allowed: [0, 1] },
    ],
    events,
    optionalTriggers: [
      dailyPendingGlobalFenceTrigger(generationTable, 'UPDATE'),
    ],
  };
  return (await proveDerivedCounterCatalog(tx, spec)) ? spec : undefined;
}
