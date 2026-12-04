import type { SqlDatabase } from '@orot/storage';
import type { LocalSourceDeletionOrigin } from '../../storage/localDataClearEvents';

// Deleting a cited source record removes the citing conversation artifact
// (conversationRecordGuards) or Summary run. A Summary with period
// dependencies is also removed when any record inside its period goes
// (symptomSummaryPeriods), which deleted IDs alone cannot tell.
const artifactSources =
  'SELECT record_id FROM conversation_artifact_sources WHERE artifact_id = ?';
const summarySources =
  'SELECT record_id FROM symptom_summary_sources WHERE summary_id = ?';
const summaryPeriods =
  'SELECT COUNT(*) AS n FROM symptom_summary_periods WHERE summary_id = ?';
const summaryRun =
  'SELECT COUNT(*) AS n FROM symptom_summary_runs WHERE id = ?';

type Shown = Readonly<{ artifactId: string; summaryId?: string }>;

/** Decide whether a committed source deletion removed a displayed startup
 * report. Cited source IDs are read once after display, so most deletions
 * are decided from the event's record IDs with no query. Only a Summary with
 * period dependencies checks its own run row, once per deletion event.
 * Deletions without record IDs (report, visit question or symptom removal)
 * and deletions during the first read count as a change. A failed check is
 * not evidence of removal and keeps the display. */
export function startupShownReportPresence(
  database: SqlDatabase,
  current: () => boolean,
) {
  const shown: Shown[] = [];
  const cited = new Set<string>();
  const periodSummaries: string[] = [];
  let settled = false;
  const ids = async (sql: string, key: string) =>
    (await database.execute(sql, [key])).rows.flatMap(row =>
      typeof row.record_id === 'string' ? [row.record_id] : [],
    );
  return {
    show(artifactId: string, summaryId?: string) {
      shown.push({ artifactId, summaryId });
    },
    /** Startup reads finished: learn what the shown reports depend on. */
    async settle() {
      for (const { artifactId, summaryId } of shown) {
        for (const id of await ids(artifactSources, artifactId)) cited.add(id);
        if (!summaryId) continue;
        for (const id of await ids(summarySources, summaryId)) cited.add(id);
        const { rows } = await database.execute(summaryPeriods, [summaryId]);
        if (Number(rows[0]?.n) > 0) periodSummaries.push(summaryId);
      }
      settled = true;
    },
    async affects(
      origin: LocalSourceDeletionOrigin,
      deleted: ReadonlySet<string> | undefined,
    ) {
      if (origin !== 'healthkit' || !deleted || !settled) return true;
      for (const id of deleted) if (cited.has(id)) return true;
      if (!periodSummaries.length || !current()) return false;
      try {
        for (const id of periodSummaries) {
          const { rows } = await database.execute(summaryRun, [id]);
          if (Number(rows[0]?.n) !== 1) return true;
        }
      } catch {
        // Unverified is not removed; keep the displayed Summary.
      }
      return false;
    },
  };
}
