import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import { dailyReportRemoteFacts } from './dailyReportRecipientFacts';
import {
  dailyReportRevision,
  type DailyReportSupplement,
} from './dailyReportSupplement';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import { prepareDailyReportTaskEvidence } from './dailyReportTaskEvidence';
import { stableJson } from './evidenceUtils';
import type { SelectedAiResolution } from './provider';
import type { ReportModelFact } from './dailyReportModelAnalysis';

type Prepared = Awaited<ReturnType<typeof prepareDailyReportFacts>>;
type Calendar = Awaited<ReturnType<typeof prepareReportCalendar>>;

/** Keep exact provider ordinals and the original app-owned sources, including
 * separate Calendar and conversation parents. */
export function prepareDailyReportGraphFacts(input: {
  snapshot: DailyReportSnapshotResult;
  prepared: Prepared;
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  /** True when the active consent does not cover imported medical documents. */
  excludeDocumentFacts?: boolean;
  external?: Calendar;
  supplement?: DailyReportSupplement;
  /** Metadata-first projection of every prepared fact, not raw deferred page contents. */
  facts: readonly ReportModelFact[];
}) {
  const { prepared, snapshot, external, supplement } = input;
  // Exclude imported medical documents only when the active consent does not cover them.
  const consented = input.excludeDocumentFacts
    ? dailyReportRemoteFacts(prepared, snapshot, external, supplement)
    : undefined;
  const indexes = consented?.indexes ?? prepared.facts.map((_, index) => index);
  if (input.facts.length !== prepared.facts.length) return;
  const facts = indexes.map(index => input.facts[index]!);
  const initial = prepared.sourceSnapshot;
  const originalLocal = snapshot.sourceSnapshot;
  if (
    stableJson([
      ...originalLocal.records,
      ...(external ? [external.source] : []),
      ...(supplement?.records ?? []),
    ]) !== stableJson(initial.records) ||
    initial.revision !==
      dailyReportRevision(originalLocal.revision, external, supplement)
  )
    return;
  const evidence = prepareDailyReportTaskEvidence({
    snapshot: initial,
    facts: facts.map((fact, ordinal) => ({
      fact,
      sources: prepared.facts[indexes[ordinal]!]!.sourceReferences,
    })),
  });
  return evidence && { evidence, indexes };
}
