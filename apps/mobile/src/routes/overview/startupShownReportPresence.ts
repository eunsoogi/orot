import type { SqlDatabase } from '@orot/storage';
import type { LocalSourceDeletionOrigin } from '../../storage/localDataClearEvents';

// Deleting a cited source record removes the citing conversation artifact
// (conversationRecordGuards). A Summary run is removed by triggers when a
// cited or in-period record goes (symptomSummaryPeriods); the committing
// transaction reports those run IDs with the deletion event.
const artifactSources =
  'SELECT record_id FROM conversation_artifact_sources WHERE artifact_id = ?';

type Shown = Readonly<{ artifactId: string; summaryId?: string }>;

/** Decide from the deletion event alone whether it removed a displayed
 * startup report; no query runs per event. Cited source IDs are read once
 * after display. A deletion without record IDs (report, visit question or
 * symptom removal), one during the first read, or one that does not report
 * removed Summary runs while a Summary is shown counts as a change. */
export function startupShownReportPresence(database: SqlDatabase) {
  const shown: Shown[] = [];
  const cited = new Set<string>();
  let settled = false;
  return {
    show(artifactId: string, summaryId?: string) {
      shown.push({ artifactId, summaryId });
    },
    /** Startup reads finished: learn which records the shown reports cite. */
    async settle() {
      for (const { artifactId } of shown) {
        const { rows } = await database.execute(artifactSources, [artifactId]);
        for (const row of rows)
          if (typeof row.record_id === 'string') cited.add(row.record_id);
      }
      settled = true;
    },
    affects(
      origin: LocalSourceDeletionOrigin,
      deleted: ReadonlySet<string> | undefined,
      removedSummaries: ReadonlySet<string> | undefined,
    ) {
      if (origin !== 'healthkit' || !deleted || !settled) return true;
      for (const id of deleted) if (cited.has(id)) return true;
      return shown.some(
        ({ summaryId }) =>
          summaryId !== undefined &&
          (!removedSummaries || removedSummaries.has(summaryId)),
      );
    },
  };
}
