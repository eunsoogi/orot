import type { SqlDatabase } from '@orot/storage';
import { removalTouchesPeriod } from '../../ragConversation/healthPeriodDeletionScope';
import {
  removedRecord,
  type LocalSourceDeletionOrigin,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';

// What storage triggers remove a shown report on: a cited source record
// (conversationRecordGuards), a cited Summary run, a counted row of a saved
// period (conversationPeriodGuards), and for a Summary run its cited or
// in-period records (symptomSummaryPeriods), which the committing
// transaction reports as `details.summaryIds`. A cited earlier conversation
// answer (`generated_conversation`) goes with its own artifact, which these
// same rules remove, and takes its descendants along (conversation_parent_*),
// so its sources and periods count as the shown report's own.
const artifactSources =
  'SELECT record_kind, record_id FROM conversation_artifact_sources WHERE artifact_id = ?';
const artifactPeriods =
  'SELECT topic, from_key, to_key FROM conversation_artifact_periods WHERE artifact_id = ?';
// Removed through the research graph's own tables: not decidable per event.
const researchKind = 'generated_research';
// Bound the ancestor walk; a deeper chain counts as undecidable.
const maxAncestors = 64;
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

type Period = Readonly<{ topic: unknown; from: unknown; to: unknown }>;

/** Decide from a deletion event alone whether it removed a displayed saved
 * report; no query runs per event. The shown artifacts' cited sources and
 * periods are read once after display. A deletion without record IDs, one
 * before that read finished, a Summary shown without its run ID, or one
 * that does not report removed Summary runs counts as a change. */
export function shownReportPresence(database?: SqlDatabase) {
  const artifacts: string[] = [];
  const summaries: (string | undefined)[] = [];
  const cited = new Set<string>();
  const citedSummaries = new Set<string>();
  const periods: Period[] = [];
  let opaque = false;
  let settled = false;
  return {
    showArtifact(artifactId: string) {
      artifacts.push(artifactId);
    },
    showSummary(summaryId: string | undefined) {
      summaries.push(summaryId);
    },
    /** Display finished: learn what the shown artifacts depend on. */
    async settle() {
      if (artifacts.length && !database) return;
      const queue = [...new Set(artifacts)];
      const seen = new Set(queue);
      for (let index = 0; index < queue.length; index++) {
        if (index >= maxAncestors) {
          opaque = true;
          break;
        }
        const id = queue[index]!;
        const [sources, windows] = await Promise.all([
          database!.execute(artifactSources, [id]),
          database!.execute(artifactPeriods, [id]),
        ]);
        for (const { record_kind: kind, record_id: record } of sources.rows) {
          if (typeof record !== 'string') opaque = true;
          else if (kind === 'generated_summary') citedSummaries.add(record);
          else if (kind === 'generated_conversation') {
            if (!seen.has(record)) {
              seen.add(record);
              queue.push(record);
            }
          } else if (kind === researchKind) opaque = true;
          else cited.add(record);
        }
        for (const row of windows.rows)
          periods.push({
            topic: row.topic,
            from: row.from_key,
            to: row.to_key,
          });
      }
      settled = true;
    },
    affects(
      origin: LocalSourceDeletionOrigin,
      deleted: ReadonlySet<string> | undefined,
      details: SourceDeletionDetails | undefined,
    ) {
      if (origin !== 'healthkit' || !deleted || !settled || opaque) return true;
      const removedRuns = details?.summaryIds;
      const runGone = (id: string | undefined) =>
        id === undefined || !removedRuns || removedRuns.has(id);
      if (summaries.some(runGone) || [...citedSummaries].some(runGone))
        return true;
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

export type ShownReportPresence = ReturnType<typeof shownReportPresence>;
