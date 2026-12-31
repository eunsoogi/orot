import { dailyGraphFailure } from './dailyReportFailureDiagnostics';
import type { DailyReportSelectedFacts } from './dailyReportResult';
import { prepareDailyReportGraphExecution } from './dailyReportGraphExecution';
import { runDailyReportTask } from './dailyReportTaskRun';
import { reportConsent } from './dailyReportAuthorizationWait';
import type { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import { remapDailyReportSelection } from './dailyReportRecipientFacts';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type {
  DailyReportRunInput,
  DailyReportFailureCode,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { SelectedAiResolution } from './provider';

/** Run the report once over the snapshot read at its start. Opening delivery is
 * owned outside and only awaited before the report is saved. */
export async function selectCurrentDailyReportFacts<
  T extends { status: string; code?: DailyReportFailureCode },
>(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  day: DailyReportCalendarWindow,
  runId: string,
  snapshot: DailyReportSnapshotResult,
  prepared: Awaited<ReturnType<typeof prepareDailyReportFacts>>,
  external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined,
  awaitOpening: () => Promise<void>,
  publish: (selection: DailyReportSelectedFacts) => Promise<T>,
  extendedReadConsent = false,
): Promise<T | { status: 'failed'; code: DailyReportFailureCode }> {
  const fail = (code: DailyReportFailureCode) => ({
    status: 'failed' as const,
    code,
  });
  if (request.signal.aborted) return fail('cancelled');
  const execution = await prepareDailyReportGraphExecution(
    input,
    request,
    selected,
    day,
    runId,
    snapshot,
    prepared,
    external,
    extendedReadConsent,
  );
  if (execution.status !== 'ready') return fail(execution.code);
  const { graph, native, links, documents, tools, owns } = execution;
  let committed: T | undefined;
  let result: Awaited<ReturnType<typeof runDailyReportTask>>;
  try {
    result = await runDailyReportTask({
      selected,
      runId,
      reportContext: {
        localDate: day.identity.localDate,
        timeZone: day.identity.timeZone,
        generationCutoff: day.generationCutoff,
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
      onDispatch: () => {
        input.deadlineContext.stage = 'provider';
      },
      tools: [
        ...tools,
        ...(documents ? [documents.tool] : []),
        ...(links?.tools ?? []),
      ],
      toolOrder: execution.toolOrder,
      declaredResultTools: execution.declaredResultTools,
      prepareContinuation: documents
        ? async continuation => documents.takeContinuation(continuation)
        : undefined,
      nativeDocument: native,
      async publishValidatedResult(response) {
        await awaitOpening();
        if (!owns()) return 'unavailable';
        committed = await publish({
          status: 'selected',
          selection: {
            status: 'selected',
            ...remapDailyReportSelection(response.value, graph.indexes),
          },
          snapshot,
          prepared,
        });
        return committed.status === 'completed' ? 'published' : 'unavailable';
      },
    });
  } finally {
    documents?.close();
    links?.close();
    native?.retire();
  }
  if (committed)
    return committed.status === 'completed' && result?.status !== 'result'
      ? fail(dailyGraphFailure(result))
      : committed;
  if (!owns()) return fail('cancelled');
  if (documents?.exhaustedWithoutEvidence()) return fail('source_unavailable');
  return fail(dailyGraphFailure(result));
}
