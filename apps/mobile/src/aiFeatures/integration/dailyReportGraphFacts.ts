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
  external?: Calendar;
  supplement?: DailyReportSupplement;
  /** Approved on-device metadata projection, not raw deferred page contents. */
  localFacts?: readonly ReportModelFact[];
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
  const remote = input.selected.remoteProcessing
    ? dailyReportRemoteFacts(prepared, snapshot, external, supplement)
    : undefined;
  const indexes = remote?.indexes ?? prepared.facts.map((_, index) => index);
  const facts = remote?.facts ?? input.localFacts;
  // The native producer must supply the reviewed metadata-first projection;
  // silently falling back to raw prepared document previews is not equivalent.
  if (!facts || indexes.length !== facts.length) return;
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
        latest.sourceSnapshot.deletionGeneration !==
          originalLocal.deletionGeneration ||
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
