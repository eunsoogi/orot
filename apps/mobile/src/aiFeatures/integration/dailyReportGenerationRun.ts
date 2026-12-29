import { sameDailyScopedSnapshotReceipt } from '../../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import type { LiveResultAuthority } from '@orot/agent-runtime';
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
  dailyReportPublicationContext,
  dailyReportResult,
  type DailyReportSelectedFacts,
} from './dailyReportResult';
import { settleCalendarAfterSave } from './dailyReportCalendarSettle';
import { afterSave } from './dailyReportSupplement';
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
    reportData.readInitialDailyReportSnapshot(input, request, calendar.context),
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
    { selected, runId, original }: Prepared,
    currentSelection: DailyReportSelectedFacts,
    authority: LiveResultAuthority,
  ) => {
    if (request.signal.aborted) return fail('cancelled');
    // A pre-dispatch reproof can have replaced the initial snapshot.
    // Only validate and save the evidence the model actually received.
    const { refresh, snapshot, prepared } = currentSelection;
    // The shared runtime just re-proved all admitted sources after the existing
    // opening settled, under the live terminal grant. Do not read them again.
    const proven = currentSelection.proven;
    if (!currentSelection.currentOwner()) return fail('cancelled');
    if (
      proven.sourceSnapshot.deletionGeneration !==
        snapshot.sourceSnapshot.deletionGeneration &&
      !sameDailyScopedSnapshotReceipt(snapshot, proven)
    )
      return fail('source_unconfirmed_after_dispatch');
    const context = dailyReportPublicationContext(
      prepared,
      proven,
      original.provider,
      calendar.context,
      external,
      input.conversationSupplement,
    );
    const report = dailyReportResult(
      currentSelection,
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
        dispatchWitness: authority,
        initialSnapshot: snapshot,
        current: currentSelection.currentOwner,
        additionalCurrent: currentSelection.additionalCurrent,
        calendarCurrent: external?.snapshot.revalidate,
      },
    );
    if (saved.status === 'failed') return fail(saved.code);
    const invalid = await afterSave(input, runId, saved);
    if (invalid) return fail(invalid);
    const settled = await settleCalendarAfterSave(
      external,
      saved,
      input,
      runId,
      signal,
    );
    if (settled) return fail(settled);
    if (saved.status === 'saved') await input.onReportSaved?.(runId);
    if (!saved.publicationCurrent()) return fail('cancelled');
    reportDailyModelDiagnostic('persistence', 'completed');
    reportDailyModelDiagnostic('workflow', 'result');
    return dailyReportLiveCommit(candidate.result, runId, saved);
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
        calendar,
        runId,
        snapshot,
        prepared,
        external,
        awaitOpening,
        async (selection, authority) => {
          if (request.signal.aborted || !selection.currentOwner())
            return fail('cancelled');
          if (!authority.isCurrent()) return fail('consent_required');
          return publish(ready, selection, authority);
        },
        extendedReadConsent,
      ),
    extendedReadConsent,
  );
  input.deadlineContext.stage = 'workflow';
  return result.status === 'failed'
    ? fail(await ready.failure(result.code))
    : result;
}
