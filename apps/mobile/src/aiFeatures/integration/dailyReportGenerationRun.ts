import { dailyReportLiveCommit } from './dailyReportLiveCommit';
import { persistDailyReportCandidate } from './dailyReportCandidatePersistence';
import { selectDailyReportProvider } from './dailyReportProviderSelection';
import { withDailyReportOpening as openingFor } from './dailyReportOpening';
import { selectCurrentDailyReportFacts } from './dailyReportCurrentSelection';
import { reportModelClaims } from './dailyReportModelAnalysis';
import { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import * as reportData from './dailyReportDataDiagnostics';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import type { DailyReportCalendarResult } from '../../healthEvidence/healthContext/dailyReportWindow';
import { providerDiagnostic } from '../../providers/diagnostics';
import { validateDailyReportCompletion } from '../../storage/dailyReportValidation';
import { dailyReportFacts } from './dailyReportFacts';
import { dailyReportAnalysis, reportObservations } from './dailyReportAnalysis';
import { settleCalendarAfterSave as settle } from './dailyReportCalendarSettle';
import * as supplement from './dailyReportSupplement';
import { reportFailureOutcome as failureOutcome } from './dailyReportFailureDiagnostics';
import type {
  DailyReportFailureCode,
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';
export async function generateDailyReportWithCalendar(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  calendar: Extract<DailyReportCalendarResult, { status: 'ready' }>,
  external?: Awaited<ReturnType<typeof prepareReportCalendar>>,
  providerSelection = () => selectDailyReportProvider(input, request),
  readInitial = (_selected: Awaited<ReturnType<typeof providerSelection>>) =>
    reportData.observeInitialDailyReportSnapshot(request.signal, () =>
      input.data.readDailyReportSnapshot!(
        calendar.context,
        request.scope,
        request.signal,
      ),
    ),
) {
  const fail = (code: DailyReportFailureCode) => {
    if (!input.deadlineContext.timedOut)
      providerDiagnostic('daily_report', 'workflow', failureOutcome(code));
    return { status: 'failed' as const, code };
  };
  let selected = await providerSelection();
  if (request.signal.aborted || selected.status === 'cancelled')
    return fail('cancelled');
  if (selected.status !== 'ready') return fail('provider_unavailable');
  type Snapshot = Awaited<
    ReturnType<NonNullable<typeof input.data.readDailyReportSnapshot>>
  >;
  let snapshot: Snapshot;
  let facts: ReturnType<typeof dailyReportFacts>;
  let providerFacts: Awaited<
    ReturnType<typeof prepareDailyReportFacts>
  >['providerFacts'];
  let sourceSnapshot: Snapshot['sourceSnapshot'];
  let required: number[];
  let factSourceIndexes: number[][];
  let baselineFacts: ReturnType<typeof dailyReportFacts> = [];
  let sleepFacts: Awaited<
    ReturnType<typeof prepareDailyReportFacts>
  >['sleepFacts'] = [];
  input.deadlineContext.stage = 'source_read';
  providerDiagnostic('daily_report', 'data', 'started');
  try {
    snapshot = await readInitial(selected);
    if (!snapshot.values.length) {
      providerDiagnostic('daily_report', 'data', 'unavailable');
      return fail('source_unavailable');
    }
    ({
      required,
      factSourceIndexes,
      sourceSnapshot,
      facts,
      providerFacts,
      baselineFacts,
      sleepFacts,
    } = await reportData.observeDailyReportData(
      'daily_report_data_projection',
      request.signal,
      () =>
        prepareDailyReportFacts(input, request, calendar, snapshot, external),
    ));
  } catch {
    if (request.signal.aborted) return fail('cancelled');
    providerDiagnostic('daily_report', 'data', 'failed');
    return fail('source_read_failed');
  }
  providerDiagnostic('daily_report', 'data', 'completed');
  input.deadlineContext.stage = 'workflow';
  let context = createDailyReportContext(
    calendar.context,
    sourceSnapshot,
    {
      providerId: selected.provider.id,
      modelId: selected.modelId,
    },
    external?.binding,
  );
  const runId = input.createRunId();
  const gate = !external && input.pauseBeforeOpening;
  const day = calendar.context;
  if (gate) {
    const resumed = await gate(request, selected, snapshot, day, runId);
    // Image observations belong to the model they were sent to.
    if (!resumed || (resumed !== true && input.conversationSupplement))
      return fail('cancelled');
    if (resumed !== true) selected = resumed;
  }
  const currentSelection = await openingFor(
    input,
    request,
    selected,
    !!external?.facts.length,
    consent =>
      selectCurrentDailyReportFacts(
        { ...input, consent },
        request,
        selected,
        calendar,
        runId,
        snapshot,
        {
          required,
          factSourceIndexes,
          sourceSnapshot,
          facts,
          providerFacts,
          baselineFacts,
          sleepFacts,
        },
        external,
      ),
  );
  input.deadlineContext.stage = 'workflow';
  if (currentSelection.status === 'failed') return fail(currentSelection.code);
  const { selection, refresh } = currentSelection;
  snapshot = currentSelection.snapshot;
  ({
    required,
    factSourceIndexes,
    sourceSnapshot,
    facts,
    providerFacts,
    baselineFacts,
    sleepFacts,
  } = currentSelection.prepared);
  let proven = currentSelection.proven;
  if (refresh) {
    const latest = await reportData.postProviderProof(
      request.signal,
      refresh.inspect,
    );
    if (
      latest.status === 'mismatch' ||
      latest.status === 'retired' ||
      (external && !(await external.snapshot.revalidate()))
    )
      return fail(
        request.signal.aborted
          ? 'cancelled'
          : 'source_unconfirmed_after_dispatch',
      );
    if (latest.status === 'equivalent') proven = latest.snapshot;
  }
  // A used Conversation photo or meal that changed fails before the save.
  if (!((await input.conversationSupplement?.reprove()) ?? true))
    return fail('source_unconfirmed_after_dispatch');
  if (!currentSelection.currentOwner()) return fail('cancelled');
  context = createDailyReportContext(
    calendar.context,
    {
      ...sourceSnapshot,
      mutationGeneration: proven.sourceSnapshot.mutationGeneration,
      revision: supplement.dailyReportRevision(
        proven.sourceSnapshot.revision,
        external,
        input.conversationSupplement,
      ),
    },
    context.provider,
    external?.binding,
  );
  const report = {
    schemaVersion: 1 as const,
    identity: context.identity,
    generatedAt: input.now(),
    observations: reportObservations(facts, required, selection.indexes),
    supportedContext: supplement.withDailyReportSupplement(
      dailyReportAnalysis(
        snapshot.values,
        snapshot.sourceSnapshot.records.slice(0, snapshot.values.length),
        selection.indexes.flatMap(index => factSourceIndexes[index] ?? []),
        baselineFacts,
        external?.facts ?? [],
        reportModelClaims(selection.analysis, facts),
        sleepFacts,
        calendar.context,
      ),
      input.conversationSupplement,
    ),
    coverage: context.sourceSnapshot.coverage,
    focusedPresentation: true as const,
    followUpQuestions: [],
  };
  const result = { status: 'completed' as const, report };
  input.deadlineContext.stage = 'validation';
  providerDiagnostic('daily_report', 'validation', 'started');
  const checked = validateDailyReportCompletion(context, result, 'publication');
  if (!checked) {
    providerDiagnostic('daily_report', 'validation', 'invalid_output');
    return fail('malformed_output');
  }
  providerDiagnostic('daily_report', 'validation', 'completed');
  if (request.signal.aborted) return fail('cancelled');
  input.deadlineContext.stage = 'save';
  providerDiagnostic('daily_report', 'persistence', 'started');
  const { mode, signal } = request;
  const candidate = {
    runId,
    context,
    result: { status: result.status, report: checked.report },
    lineage: snapshot.lineage,
    mode: mode.kind === 'revise' ? mode : { kind: 'initial' as const },
  };
  const saved = await persistDailyReportCandidate(
    input,
    candidate,
    calendar.context,
    request.signal,
    {
      selected,
      // Only the atomic save can admit a new local proof after mutation drift.
      refresh,
      dispatchAuthority: input.dispatchAuthority,
      current: currentSelection.currentOwner,
      calendarCurrent: external?.snapshot.revalidate,
    },
  );
  if (saved.status === 'failed') return fail(saved.code);
  const afterSave = await supplement.afterSave(input, runId, saved);
  if (afterSave) return fail(afterSave);
  const settled = await settle(external, saved, input, runId, signal);
  if (settled) return fail(settled);
  if (!saved.publicationCurrent()) return fail('cancelled');
  providerDiagnostic('daily_report', 'persistence', 'completed');
  providerDiagnostic('daily_report', 'workflow', 'result');
  return dailyReportLiveCommit(candidate.result, runId, saved);
}
