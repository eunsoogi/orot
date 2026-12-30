import { continueDailyReport } from './dailyReportContinue';
import { hasDailyReportExtendedConsent } from './dailyReportConsentRequest';
import { dailyReportLiveCommit } from './dailyReportLiveCommit';
import { persistDailyReportCandidate } from './dailyReportCandidatePersistence';
import { selectDailyReportProvider } from './dailyReportProviderSelection';
import { withDailyReportOpening as openingFor } from './dailyReportOpening';
import { selectCurrentDailyReportFacts } from './dailyReportCurrentSelection';
import { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import * as reportData from './dailyReportDataDiagnostics';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import type { DailyReportCalendarResult } from '../../healthEvidence/healthContext/dailyReportWindow';
import { validateDailyReportCompletion } from '../../storage/dailyReportValidation';
import {
  dailyReportResult,
  type DailyReportSelectedFacts,
} from './dailyReportResult';
import {
  reportDailyModelDiagnostic,
  reportDailyWorkflowFailure,
} from './dailyReportFailureDiagnostics';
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
    if (!input.deadlineContext.timedOut) reportDailyWorkflowFailure(code);
    return { status: 'failed' as const, code };
  };
  // Reuse owned Calendar and selection promises, including after warm resume.
  const factsScope = { input, request, calendar, external };
  const prepare = async () => {
    let selected = await providerSelection();
    if (request.signal.aborted || selected.status === 'cancelled')
      return fail('cancelled');
    if (selected.status !== 'ready') return fail(selected.code);
    const preparedSelection = selected;
    let snapshot: Awaited<ReturnType<typeof readInitial>>;
    let prepared: Awaited<ReturnType<typeof prepareDailyReportFacts>>;
    input.deadlineContext.stage = 'source_read';
    reportDailyModelDiagnostic('data', 'started');
    try {
      snapshot = await readInitial(selected);
      const facts = input.conversationSupplement?.facts;
      if (!snapshot.values.length && !facts?.length) {
        reportDailyModelDiagnostic('data', 'unavailable');
        return fail('source_unavailable');
      }
      prepared = await reportData.observeDailyReportData(
        'daily_report_data_projection',
        request.signal,
        () => prepareDailyReportFacts(factsScope, snapshot, preparedSelection),
      );
    } catch {
      if (request.signal.aborted) return fail('cancelled');
      reportDailyModelDiagnostic('data', 'failed');
      return fail('source_read_failed');
    }
    reportDailyModelDiagnostic('data', 'completed');
    input.deadlineContext.stage = 'workflow';
    const original = createDailyReportContext(
      calendar.context,
      prepared.sourceSnapshot,
      { providerId: selected.provider.id, modelId: selected.modelId },
      external?.binding,
    );
    const runId = input.createRunId();
    const resumed = await continueDailyReport(
      external ? {} : input,
      request,
      selected,
      snapshot,
      calendar.context,
      runId,
    );
    if (resumed.status === 'failed') return fail(resumed.code);
    selected = resumed.selected;
    return {
      status: 'prepared' as const,
      selected,
      snapshot,
      prepared,
      original,
      runId,
      failure: resumed.failure,
    };
  };
  type Prepared = Extract<
    Awaited<ReturnType<typeof prepare>>,
    { status: 'prepared' }
  >;
  const publish = async (
    { runId, original: context }: Prepared,
    selection: DailyReportSelectedFacts,
  ) => {
    if (request.signal.aborted) return fail('cancelled');
    const report = dailyReportResult(
      selection,
      context,
      calendar.context,
      input.now(),
      external,
      input.conversationSupplement,
    );
    const result = { status: 'completed' as const, report };
    input.deadlineContext.stage = 'validation';
    reportDailyModelDiagnostic('validation', 'started');
    const checked = validateDailyReportCompletion(
      context,
      result,
      'publication',
    );
    if (!checked) {
      reportDailyModelDiagnostic('validation', 'invalid_output');
      return fail('malformed_output');
    }
    reportDailyModelDiagnostic('validation', 'completed');
    if (request.signal.aborted) return fail('cancelled');
    input.deadlineContext.stage = 'save';
    reportDailyModelDiagnostic('persistence', 'started');
    const { mode } = request;
    const candidate = {
      runId,
      context,
      result: { status: result.status, report: checked.report },
      lineage: selection.snapshot.lineage,
      mode: mode.kind === 'revise' ? mode : { kind: 'initial' as const },
    };
    const saved = await persistDailyReportCandidate(
      input,
      candidate,
      calendar.context,
      request.signal,
    );
    if (saved.status === 'failed') return fail(saved.code);
    if (saved.status === 'saved') await input.onReportSaved?.(runId);
    if (request.signal.aborted) return fail('cancelled');
    reportDailyModelDiagnostic('persistence', 'completed');
    reportDailyModelDiagnostic('workflow', 'result');
    return dailyReportLiveCommit(candidate.result, runId, {
      context,
      status: saved.status,
    });
  };
  const ready = await prepare();
  if (ready.status !== 'prepared') return ready;
  const { selected, snapshot, prepared, runId } = ready;
  if (request.signal.aborted) return fail('cancelled');
  const includesSystemCalendar = !!external?.facts.length;
  const extendedReadConsent = await hasDailyReportExtendedConsent(
    input.consent,
    selected,
    runId,
    {
      includesSystemCalendar,
      includesMeals: input.conversationSupplement?.includesMeals === true,
    },
    request.signal,
  );
  if (request.signal.aborted) return fail('cancelled');
  const result = await openingFor(
    input,
    request,
    selected,
    includesSystemCalendar,
    (consent, awaitOpening) =>
      selectCurrentDailyReportFacts(
        { ...input, consent },
        request,
        selected,
        calendar.context,
        runId,
        snapshot,
        prepared,
        external,
        awaitOpening,
        selection => publish(ready, selection),
        extendedReadConsent,
      ),
    extendedReadConsent,
  );
  input.deadlineContext.stage = 'workflow';
  return result.status === 'failed'
    ? fail(await ready.failure(result.code))
    : result;
}
