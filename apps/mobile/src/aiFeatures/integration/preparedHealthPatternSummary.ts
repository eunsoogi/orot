import type { SqlDatabase } from '@orot/storage';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import {
  createHealthContextReader,
  type HealthContextReader,
} from '../../healthEvidence/healthContext/reader';
import {
  confirmHealthPatternRecommendationGeneration,
  readCommittedHealthPatternRecommendations,
} from '../../healthEvidence/healthContext/healthPatternSummary';
import type { HealthPatternRecommendationSummary } from '../../healthEvidence/healthContext/healthPatternEligibility';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { supportsSelectedHealthPatternPlan } from './selectedPatternQuantityReader';
import type { ReadCommittedHealthPatternSummary } from './useCommittedHealthPatternRecommendations';

const unavailable = { status: 'unavailable' } as const;
const cancelled = { status: 'cancelled' } as const;

/** Borrows the pre-existing AI owner only; missing data never opens the
 * database, runs a detailed projection, or promotes an unverified summary. */
export function createPreparedHealthPatternSummaries() {
  const readers = new WeakMap<SqlDatabase, HealthContextReader>();
  const readCommittedHealthPatternSummary: ReadCommittedHealthPatternSummary =
    async ({ window, signal, isCurrent }) => {
      const routeCurrent = () => !signal.aborted && isCurrent() === true;
      try {
        if (!routeCurrent()) return cancelled;
        const confirm = bindLocalProtectedDataGeneration();
        if (!confirm || !(await confirm()) || !routeCurrent())
          return unavailable;
        const database = currentCanonicalEvidenceOwner();
        if (!database) return unavailable;
        const current = () =>
          routeCurrent() && currentCanonicalEvidenceOwner() === database;
        const stillCurrent = async () =>
          current() && (await confirm()) && current();
        if (!(await stillCurrent())) return cancelled;
        let reader = readers.get(database);
        if (!reader) {
          reader = createHealthContextReader(database);
          readers.set(database, reader);
        }
        const summary = await readCommittedHealthPatternRecommendations(
          reader,
          {
            window,
            signal,
            current,
            protectedDataAvailable: stillCurrent,
            canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
          },
        );
        if (summary.status !== 'ready') return summary;
        return (await confirmHealthPatternRecommendationGeneration(summary)) &&
          current()
          ? summary
          : cancelled;
      } catch {
        return routeCurrent() ? unavailable : cancelled;
      }
    };
  return {
    readCommittedHealthPatternSummary,
    async confirmPreparedHealthPatternSummary(
      summary: HealthPatternRecommendationSummary,
    ) {
      return confirmHealthPatternRecommendationGeneration(summary);
    },
  };
}
