import type { SqlDatabase } from '@orot/storage';
import type { readIsolatedOverview } from '../../storage/secureDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { bindLocalEncounterProtection } from '../../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  prepareOverviewStepFact,
  restoreOverviewStepFact,
} from './overviewStepFact';

export function createProtectedOverviewStepSource(
  database: SqlDatabase,
  isCurrent: (database: SqlDatabase) => boolean,
  reader: typeof readIsolatedOverview.readSteps,
) {
  let warm: Promise<void> | undefined;
  function owner(signal: AbortSignal, active: () => boolean) {
    const native = bindLocalEncounterProtection(conversationExecutionNative());
    if (!native) return;
    const current = () => !signal.aborted && active() && isCurrent(database);
    const protectedDataAvailable = async () =>
      current() &&
      (await native.protectedDataAvailable()) === true &&
      current();
    return {
      signal,
      owner: { current, protectedDataAvailable },
      async read(asOf: Date, demand: AbortSignal) {
        if (demand.aborted || !(await protectedDataAvailable())) return;
        // Schema initialization belongs to the current canonical writer. The
        // isolated projection never opens a fallback or initializes schema.
        warm ??= database
          .transaction(ensureHealthContextGeneration)
          .catch(error => {
            warm = undefined;
            throw error;
          });
        await warm;
        if (demand.aborted || !(await protectedDataAvailable())) return;
        let prepared: Parameters<Parameters<typeof reader>[2]>[0];
        const status = await reader(asOf, demand, result => {
          prepared = result;
        });
        return status === 'published' &&
          !demand.aborted &&
          (await protectedDataAvailable())
          ? prepared
          : undefined;
      },
    };
  }
  return {
    async readOverviewStepSource(signal: AbortSignal, active: () => boolean) {
      const admitted = owner(signal, active);
      return (
        admitted && prepareOverviewStepFact({ ...admitted, asOf: new Date() })
      );
    },
    async restoreOverviewStepSource(receipt: unknown, signal: AbortSignal) {
      const admitted = owner(signal, () => true);
      return admitted && restoreOverviewStepFact(receipt, admitted);
    },
  };
}
