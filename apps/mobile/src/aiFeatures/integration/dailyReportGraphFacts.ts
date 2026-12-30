import { sameDailyScopedSnapshotReceipt } from '../../healthEvidence/healthContext/dailyReportScopedProofRegistry';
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
 * separately proved Calendar and conversation parents. A refreshed generation
 * cannot alter a fact or its admitted dependencies. */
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
  current(): boolean;
  /** One freshness pass over the exact DB snapshot, Calendar and conversation supplement. */
  reproveAdmittedSources(
    signal: AbortSignal,
  ): Promise<DailyReportSnapshotResult | null>;
}) {
  const { prepared, snapshot, external, supplement } = input;
  const current = () =>
    input.current() &&
    external?.snapshot.isCurrent() !== false &&
    supplement?.current() !== false;
  if (!current()) return;
  // Exclude imported medical documents only when the active consent does not cover them.
  const consented = input.excludeDocumentFacts
    ? dailyReportRemoteFacts(prepared, snapshot, external, supplement)
    : undefined;
  const indexes = consented?.indexes ?? prepared.facts.map((_, index) => index);
  if (input.facts.length !== prepared.facts.length) return;
  const facts = indexes.map(index => input.facts[index]!);
  const initial = prepared.sourceSnapshot;
  const originalLocal = snapshot.sourceSnapshot;
  const join = (local: DailyReportSnapshotResult['sourceSnapshot']) => [
    ...local.records,
    ...(external ? [external.source] : []),
    ...(supplement?.records ?? []),
  ];
  if (
    stableJson(join(originalLocal)) !== stableJson(initial.records) ||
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
    current,
    async reprove(signal) {
      if (signal.aborted || !current()) return null;
      const latest = await input.reproveAdmittedSources(signal);
      if (
        !latest ||
        signal.aborted ||
        !current() ||
        (latest.sourceSnapshot.deletionGeneration !==
          originalLocal.deletionGeneration &&
          !sameDailyScopedSnapshotReceipt(snapshot, latest)) ||
        stableJson(join(latest.sourceSnapshot)) !==
          stableJson(initial.records) ||
        // The reader has proved equivalence; verify actual scope and coverage
        // separately before keeping the original graph revision alias.
        stableJson(latest.sourceSnapshot.coverage) !==
          stableJson(originalLocal.coverage)
      )
        return null;
      return {
        revision: initial.revision,
        records: join(latest.sourceSnapshot),
      };
    },
  });
  return evidence && { evidence, indexes };
}
