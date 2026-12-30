import type { LiveResultAuthority } from '@orot/agent-runtime';
import { dailyGraphFailure } from './dailyReportFailureDiagnostics';
import type { DailyReportSelectedFacts } from './dailyReportResult';
import { createDailyReportLiveProof } from './dailyReportLiveProof';
import { prepareDailyReportGraphExecution } from './dailyReportGraphExecution';
import { runDailyReportTask } from './dailyReportTaskRun';
import { reportConsent } from './dailyReportAuthorizationWait';
import { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import { observeDailyReportData } from './dailyReportDataDiagnostics';
import { remapDailyReportSelection } from './dailyReportRecipientFacts';
import { stableJson } from './evidenceUtils';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type {
  DailyReportRunInput,
  DailyReportFailureCode,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { SelectedAiResolution } from './provider';

type Calendar = Extract<
  ReturnType<typeof createDailyReportCalendarWindow>,
  { status: 'ready' }
>;
/** A changed pre-dispatch input may be readmitted once, never replaying a remote
 * execution. Each attempt builds a fresh payload and passes exact consent again.
 * Opening delivery is owned outside this loop and is never repeated here. */
export async function selectCurrentDailyReportFacts<
  T extends { status: string; code?: DailyReportFailureCode },
>(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  calendar: Calendar,
  runId: string,
  original: DailyReportSnapshotResult,
  originalFacts: Awaited<ReturnType<typeof prepareDailyReportFacts>>,
  external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined,
  awaitOpening: () => Promise<void>,
  publish: (
    selection: DailyReportSelectedFacts,
    authority: LiveResultAuthority,
  ) => Promise<T>,
  extendedReadConsent = false,
): Promise<T | { status: 'failed'; code: DailyReportFailureCode }> {
  const identity = stableJson([
    calendar,
    request.timeZone,
    request.scope,
    request.mode,
  ]);
  const currentOwner = () =>
    !request.signal.aborted &&
    identity ===
      stableJson([calendar, request.timeZone, request.scope, request.mode]);
  let snapshot = original;
  let prepared = originalFacts;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!currentOwner())
      return { status: 'failed' as const, code: 'cancelled' as const };
    const proof = createDailyReportLiveProof(
      input,
      request,
      snapshot,
      calendar.context,
      external,
      currentOwner,
    );
    const { refresh, revalidate } = proof;
    const fail = (code: DailyReportFailureCode) => ({
      status: 'failed' as const,
      code,
    });
    const execution = await prepareDailyReportGraphExecution(
      input,
      request,
      selected,
      calendar.context,
      runId,
      snapshot,
      prepared,
      external,
      proof,
      currentOwner,
      extendedReadConsent,
    );
    if (execution.status !== 'ready') return fail(execution.code);
    const {
      graph,
      native,
      nativeCurrent,
      links,
      documents,
      tools,
      toolOrder,
      declaredResultTools,
      owns,
    } = execution;
    let committed: T | undefined;
    let result: Awaited<ReturnType<typeof runDailyReportTask>>;
    try {
      result = await runDailyReportTask({
        selected,
        runId,
        reportContext: {
          localDate: calendar.context.identity.localDate,
          timeZone: calendar.context.identity.timeZone,
          generationCutoff: calendar.context.generationCutoff,
        },
        includesSystemCalendar: !!external?.facts.length,
        includesMeals: input.conversationSupplement?.includesMeals,
        extendedReadConsent,
        evidence: graph.evidence,
        consent: reportConsent(input.consent, input.deadlineContext),
        onConsent: () => {
          input.deadlineContext.stage = 'consent';
        },
        signal: request.signal,
        current: owns,
        revalidateAdditional: links ? () => links.current() : undefined,
        onDispatch: proof.markDispatch,
        tools: [
          ...tools,
          ...(documents ? [documents.tool] : []),
          ...(links?.tools ?? []),
        ],
        toolOrder,
        declaredResultTools,
        prepareContinuation: documents
          ? async continuation => documents.takeContinuation(continuation)
          : undefined,
        nativeDocument: native
          ? {
              owner: native,
              reprove: async signal =>
                nativeCurrent() &&
                (await revalidate(signal)) &&
                (!links || (await links.current())) &&
                nativeCurrent(),
            }
          : undefined,
        async prepareValidatedPublication(authority) {
          await awaitOpening();
          return owns() && authority.isCurrent();
        },
        async publishValidatedResult(response, authority) {
          if (!owns() || native?.sourceCurrent?.() === false)
            return 'stale_evidence';
          const selection = remapDailyReportSelection(
            response.value,
            graph.indexes,
          );
          committed = await publish(
            {
              status: 'selected',
              selection: { status: 'selected', ...selection },
              snapshot,
              prepared,
              refresh,
              proven: proof.proven,
              currentOwner: () => owns() && native?.sourceCurrent?.() !== false,
              ...(links ? { additionalCurrent: links.current } : {}),
            },
            authority,
          );
          return committed.status === 'completed'
            ? 'published'
            : committed.code === 'consent_required'
              ? 'consent_required'
              : committed.code === 'source_unconfirmed_after_dispatch'
                ? 'stale_evidence'
                : 'unavailable';
        },
      });
    } finally {
      documents?.close();
      links?.close();
      native?.retire();
    }
    if (committed) {
      return committed.status === 'completed' && result?.status !== 'result'
        ? fail(dailyGraphFailure(result))
        : committed;
    }
    if (!owns()) return fail('cancelled');
    if (documents?.exhaustedWithoutEvidence())
      return fail('source_unavailable');
    if (
      result?.status !== 'stale_evidence' ||
      proof.dispatched ||
      attempt !== 0 ||
      !refresh
    ) {
      return fail(
        (!proof.dispatched || proof.changed) &&
          result?.status === 'stale_evidence'
          ? 'source_revision_changed'
          : dailyGraphFailure(result),
      );
    }
    const current = await observeDailyReportData(
      'daily_report_data_retry_snapshot',
      request.signal,
      () => refresh.read(request.signal),
    );
    if (!current)
      return { status: 'failed' as const, code: 'source_read_failed' as const };
    if (!current.values.length && !input.conversationSupplement?.facts.length)
      return { status: 'failed' as const, code: 'source_unavailable' as const };
    if (external && !(await external.snapshot.revalidate()))
      return fail('source_revision_changed');
    snapshot = current;
    prepared = await observeDailyReportData(
      'daily_report_data_retry_projection',
      request.signal,
      () =>
        prepareDailyReportFacts(
          { input, request, calendar, external },
          snapshot,
          selected,
        ),
    );
  }
  return {
    status: 'failed' as const,
    code: 'source_revision_changed' as const,
  };
}
