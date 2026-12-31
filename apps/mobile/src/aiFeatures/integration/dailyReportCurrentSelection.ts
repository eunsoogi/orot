import { ReadRecordDeletedError } from '../../storage/conversationWaitingReads';
import { dailyReportReads } from './dailyReportReads';
import { refuseDeletedReads } from './refuseDeletedReads';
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
  const { wereDeleted } = input.data;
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
      ...(wereDeleted &&
        refuseDeletedReads(input.consent, () =>
          wereDeleted(
            dailyReportReads(snapshot.lineage, graph.evidence.sources),
          ),
        )),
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
  } catch (error) {
    if (error instanceof ReadRecordDeletedError)
      return fail('read_record_deleted');
    throw error;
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
