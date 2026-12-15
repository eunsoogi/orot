import type { SqlDatabase } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from '../../storage/protectedReadEpoch';
import { removalTouchesPeriod } from '../../ragConversation/healthPeriodDeletionScope';
import {
  removedRecord,
  type LocalSourceDeletionOrigin,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';
import {
  readShownReportDependencies,
  type ShownReportDependencies,
} from './shownReportDependencies';

const SORTABLE_EPOCH_OFFSET_SECONDS = 100_000_000_000;

/** The exact inverse of `localQueryTimestampKey`; undefined (unreadable,
 * counted as touching) for any other value. */
function keyInstant(value: unknown) {
  const match =
    typeof value === 'string' ? /^(\d{12})\.(\d*)!$/u.exec(value) : null;
  if (!match) return undefined;
  const seconds = Number(match[1]) - SORTABLE_EPOCH_OFFSET_SECONDS;
  const whole = new Date(seconds * 1000).toISOString();
  if (!/^\d{4}-/u.test(whole)) return undefined;
  return `${whole.slice(0, 19)}${match[2] ? `.${match[2]}` : ''}Z`;
}

/** Decide from a deletion event alone whether it removed a displayed saved
 * report; no query runs per event. A HealthKit commit names the saved
 * reports and Summary runs its triggers removed, whichever row change caused
 * it (`details.artifactIds`, `details.summaryIds`); that is exact. Otherwise
 * what the shown artifacts depend on is read once after display
 * (`readShownReportDependencies`). A deletion
 * without record IDs, one before that read finished, a Summary shown without
 * its run ID, or one that does not report removed Summary runs counts as a
 * change. */
export function shownReportPresence(database?: SqlDatabase) {
  const artifacts: string[] = [];
  const summaries: (string | undefined)[] = [];
  let found: ShownReportDependencies | undefined;
  return {
    showArtifact(artifactId: string) {
      artifacts.push(artifactId);
    },
    showSummary(summaryId: string | undefined) {
      summaries.push(summaryId);
    },
    /** Something saved was displayed. */
    shows() {
      return artifacts.length > 0 || summaries.length > 0;
    },
    /** Display finished: learn what the shown artifacts depend on. */
    async settle() {
      if (!artifacts.length) {
        found = readNothing();
        return;
      }
      if (database)
        found = await readShownReportDependencies(database, artifacts);
    },
    /** Whether a visibility change of `sessionId` can remove the report: a
     * conversation that a shown report or one of its ancestors belongs to.
     * Before the dependencies were read only the shown conversation counts,
     * which its owner already follows. */
    dependsOnSession(sessionId: string) {
      return found?.sessions.has(sessionId) === true;
    },
    /** Only typed, already-settled conversation lineage can explain a withdrawal. */
    namesAncestor(root: string) {
      return (
        !artifacts.includes(root) &&
        found?.opaque === false &&
        found.reports.has(root)
      );
    },
    affects(
      origin: LocalSourceDeletionOrigin,
      deleted: ReadonlySet<string> | undefined,
      details: SourceDeletionDetails | undefined,
    ) {
      // A known foreign protected DB cannot withdraw this owned display. Keep
      // the existing conservative check when either side has no owner receipt.
      const owner = database && protectedDatabaseOwnerIdentity(database);
      if (
        origin === 'local' &&
        owner &&
        details?.databaseOwner &&
        details.databaseOwner !== owner
      )
        return false;
      if (
        origin === 'local' &&
        details?.scopedDerivedDeletion &&
        artifacts.length &&
        !summaries.length
      ) {
        const removedReports = details.artifactIds;
        const removedRuns = details.summaryIds;
        if (!removedReports || !removedRuns || !found || found.opaque)
          return true;
        const {
          visitQuestionIds: changed,
          invalidatedArtifactIds: invalidated,
        } = details.scopedDerivedDeletion;
        return (
          Boolean(
            changed &&
            [...changed].some(id =>
              found?.citedByKind.get('visit_question')?.has(id),
            ),
          ) ||
          [...found.reports].some(
            id => removedReports.has(id) || invalidated?.has(id),
          ) ||
          [...found.citedSummaries].some(id => removedRuns.has(id))
        );
      }
      if (
        origin === 'local' &&
        details?.legacySymptomFence &&
        artifacts.length &&
        !summaries.length
      ) {
        if (!found || found.opaque || found.citedSummaries.size) return true;
        const { id, effectiveAt } = details.legacySymptomFence;
        return (
          found.citedByKind.get('symptom_entry')?.has(id) ||
          found.periods.some(({ topic, from, to }) =>
            removalTouchesPeriod(
              { kind: 'symptom_entry', effectiveAt },
              topic,
              {
                fromInclusive: keyInstant(from),
                toExclusive: keyInstant(to),
              },
            ),
          )
        );
      }
      if (origin !== 'healthkit' || !deleted) return true;
      const removedRuns = details?.summaryIds;
      const runGone = (id: string | undefined) =>
        id === undefined || !removedRuns || removedRuns.has(id);
      if (summaries.some(runGone)) return true;
      // Every removed conversation artifact is named. A report whose earlier
      // answer was removed can stay stored but is no longer readable.
      const removedReports = details?.artifactIds;
      if (removedReports && removedRuns) {
        if (artifacts.some(id => removedReports.has(id))) return true;
        if (found && !found.opaque)
          return [...found.reports].some(id => removedReports.has(id));
      }
      if (!found || found.opaque) return true;
      const { cited, citedSummaries, periods } = found;
      if ([...citedSummaries].some(runGone)) return true;
      for (const id of deleted) {
        if (cited.has(id)) return true;
        if (!periods.length) continue;
        const record = removedRecord(id);
        if (!record) return true;
        for (const { topic, from, to } of periods)
          if (
            removalTouchesPeriod(record, topic, {
              fromInclusive: keyInstant(from),
              toExclusive: keyInstant(to),
            })
          )
            return true;
      }
      return false;
    },
  };
}

function readNothing(): ShownReportDependencies {
  return {
    cited: new Set(),
    citedByKind: new Map(),
    reports: new Set(),
    citedSummaries: new Set(),
    periods: [],
    sessions: new Set(),
    opaque: false,
  };
}

export type ShownReportPresence = ReturnType<typeof shownReportPresence>;
