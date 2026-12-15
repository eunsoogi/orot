import { runDailyReportWorkflow } from '@orot/agent-runtime';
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
import { providerDiagnostic } from '../../providers/diagnostics';
import { validateDailyReportCompletion } from '../../storage/dailyReportValidation';
import {
  dailyReportResult,
  type DailyReportSelectedFacts,
} from './dailyReportResult';
import { settleCalendarAfterSave } from './dailyReportCalendarSettle';
import { afterSave, dailyReportRevision } from './dailyReportSupplement';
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

  // Calendar preparation and any overlapping selection are still owned by
  // generateDailyReport. Consume its promises once, including warm resumption.
  const prepare = async () => {
    let selected = await providerSelection();
    if (request.signal.aborted || selected.status === 'cancelled')
      return fail('cancelled');
    if (selected.status !== 'ready') return fail('provider_unavailable');
    let snapshot: Awaited<ReturnType<typeof readInitial>>;
    let prepared: Awaited<ReturnType<typeof prepareDailyReportFacts>>;
    input.deadlineContext.stage = 'source_read';
    providerDiagnostic('daily_report', 'data', 'started');
    try {
      snapshot = await readInitial(selected);
      const facts = input.conversationSupplement?.facts;
      if (!snapshot.values.length && !facts?.length) {
        providerDiagnostic('daily_report', 'data', 'unavailable');
        return fail('source_unavailable');
      }
      prepared = await reportData.observeDailyReportData(
        'daily_report_data_projection',
        request.signal,
        () =>
          prepareDailyReportFacts(input, request, calendar, snapshot, external),
      );
    } catch {
      if (request.signal.aborted) return fail('cancelled');
      providerDiagnostic('daily_report', 'data', 'failed');
      return fail('source_read_failed');
    }
    providerDiagnostic('daily_report', 'data', 'completed');
    input.deadlineContext.stage = 'workflow';
    const original = createDailyReportContext(
      calendar.context,
      prepared.sourceSnapshot,
      { providerId: selected.provider.id, modelId: selected.modelId },
      external?.binding,
    );
    const runId = input.createRunId();
    const gate = !external && input.pauseBeforeOpening;
    if (gate) {
      const resumed = await gate(
        request,
        selected,
        snapshot,
        calendar.context,
        runId,
      );
      // An observation may only accompany the model that received the image.
      if (!resumed || (resumed !== true && input.conversationSupplement))
        return fail('cancelled');
      if (resumed !== true) selected = resumed;
    }
    return {
      status: 'prepared' as const,
      selected,
      snapshot,
      prepared,
      original,
      runId,
    };
  };
  type Prepared = Extract<
    Awaited<ReturnType<typeof prepare>>,
    { status: 'prepared' }
  >;
  const analyze = async ({ selected, snapshot, prepared, runId }: Prepared) => {
    if (request.signal.aborted) return fail('cancelled');
    const current = await openingFor(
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
          prepared,
          external,
        ),
    );
    input.deadlineContext.stage = 'workflow';
    return current.status === 'failed' ? fail(current.code) : current;
  };
  const publish = async (
    { selected, runId, original }: Prepared,
    currentSelection: DailyReportSelectedFacts,
  ) => {
    if (request.signal.aborted) return fail('cancelled');
    // A pre-dispatch reproof can have replaced the initial snapshot.
    // Only validate and save the evidence the model actually received.
    const { refresh, snapshot, prepared } = currentSelection;
    const { sourceSnapshot } = prepared;
    let proven = currentSelection.proven;
    if (refresh) {
      // An unavailable optional freshness read is not a new authorization.
      // Keep the dispatched proof; the atomic save still checks retained
      // records, epochs, Calendar, cancellation and the current owner.
      const latest = await reportData
        .postProviderProof(request.signal, refresh.inspect)
        .catch(() => ({
          status: request.signal.aborted
            ? ('retired' as const)
            : ('unavailable' as const),
        }));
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
    // Protected attachments are outside the local snapshot's mutation proof.
    if (
      input.conversationSupplement &&
      !(await input.conversationSupplement.reprove())
    )
      return fail('source_unconfirmed_after_dispatch');
    if (!currentSelection.currentOwner()) return fail('cancelled');
    const context = createDailyReportContext(
      calendar.context,
      {
        ...sourceSnapshot,
        mutationGeneration: proven.sourceSnapshot.mutationGeneration,
        revision: dailyReportRevision(
          proven.sourceSnapshot.revision,
          external,
          input.conversationSupplement,
        ),
      },
      original.provider,
      external?.binding,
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
    providerDiagnostic('daily_report', 'validation', 'started');
    const checked = validateDailyReportCompletion(
      context,
      result,
      'publication',
    );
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
    if (!saved.publicationCurrent()) return fail('cancelled');
    providerDiagnostic('daily_report', 'persistence', 'completed');
    providerDiagnostic('daily_report', 'workflow', 'result');
    return dailyReportLiveCommit(candidate.result, runId, saved);
  };
  return runDailyReportWorkflow<
    Prepared,
    DailyReportSelectedFacts,
    ReturnType<typeof fail>,
    Awaited<ReturnType<typeof publish>>
  >({ prepare, analyze, publish });
}
