import { bindDailyReportLocalDocumentTool } from './dailyReportLocalDocumentTool';
import { bindDailyReportRemoteTools } from './dailyReportRemoteTools';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';
import { hasSevereReportBloodPressure } from './dailyReportGuidance';
import { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import { observeDailyReportData } from './dailyReportDataDiagnostics';
import { selectDailyReportFacts } from './dailyReportModel';
import {
  dailyReportRemoteFacts,
  remapDailyReportSelection,
} from './dailyReportRecipientFacts';
import { stableJson } from './evidenceUtils';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type {
  DailyReportRunInput,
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
export async function selectCurrentDailyReportFacts(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  calendar: Calendar,
  runId: string,
  original: DailyReportSnapshotResult,
  originalFacts: Awaited<ReturnType<typeof prepareDailyReportFacts>>,
  external?: Awaited<ReturnType<typeof prepareReportCalendar>>,
) {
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
    const refresh = input.prepareSnapshotRefresh?.(
      snapshot,
      calendar.context,
      request.scope,
    );
    let proven = snapshot;
    const revalidate = (signal: AbortSignal) =>
      observeDailyReportData('daily_report_data_reproof', signal, async () => {
        input.deadlineContext.stage = 'source_read';
        reportDailyModelDiagnostic('data', 'started');
        if (!currentOwner() || signal.aborted) return false;
        let current: DailyReportSnapshotResult | null;
        let calendarCurrent: boolean;
        let supplementCurrent: boolean;
        try {
          // Distinct local authorities can be checked together after consent.
          // Their results are not transferable grants; both must still hold.
          [current, calendarCurrent, supplementCurrent] = await Promise.all([
            refresh
              ? refresh(signal)
              : input.data.readDailyReportSnapshot!(
                  calendar.context,
                  request.scope,
                  signal,
                ),
            external?.snapshot.revalidate(signal) ?? Promise.resolve(true),
            input.conversationSupplement?.reprove() ?? Promise.resolve(true),
          ]);
        } catch (error) {
          if (!signal.aborted) reportDailyModelDiagnostic('data', 'failed');
          throw error;
        }
        reportDailyModelDiagnostic('data', 'completed');
        input.deadlineContext.stage = 'workflow';
        if (
          !currentOwner() ||
          !current ||
          signal.aborted ||
          !calendarCurrent ||
          !supplementCurrent ||
          input.conversationSupplement?.current() === false ||
          (external && !external.snapshot.isCurrent())
        )
          return false;
        if (
          !refresh &&
          (stableJson(current.sourceSnapshot) !==
            stableJson(snapshot.sourceSnapshot) ||
            stableJson(current.recipientProvenance ?? null) !==
              stableJson(snapshot.recipientProvenance ?? null))
        )
          return false;
        // No asynchronous check can keep a retired request current.
        if (!currentOwner() || signal.aborted) return false;
        proven = current;
        return true;
      });
    const allowAnalysis = !hasSevereReportBloodPressure(snapshot.values);
    const open = input.openNativeDailyDocumentOwner;
    let sourceCurrent: (() => boolean) | undefined;
    const localDocumentTool =
      allowAnalysis && refresh && open
        ? bindDailyReportLocalDocumentTool({
            selected,
            runId,
            snapshot,
            factSourceIndexes: prepared.factSourceIndexes,
            completeProjectedIndexes: prepared.completeProjectedIndexes,
            links: input.links,
            day: calendar.context,
            data: input.data,
            current: () =>
              currentOwner() &&
              input.conversationSupplement?.current() !== false,
            reprove: async signal =>
              (await revalidate(signal)) ? proven : null,
            open: context => {
              const owner = open(context);
              sourceCurrent = owner?.sourceCurrent;
              return owner;
            },
          })
        : undefined;
    const recipientFacts = selected.remoteProcessing
      ? dailyReportRemoteFacts(
          prepared,
          snapshot,
          external,
          input.conversationSupplement,
        )
      : undefined;
    if (
      recipientFacts &&
      !recipientFacts.facts.some(fact => fact.role === 'evidence')
    )
      return { status: 'failed' as const, code: 'source_unavailable' as const };
    const remoteIndexMap = recipientFacts
      ? new Map(recipientFacts.indexes.map((c, e) => [c, e]))
      : undefined;
    const remoteTools =
      allowAnalysis && selected.remoteProcessing && remoteIndexMap
        ? bindDailyReportRemoteTools({
            selected,
            snapshot,
            factSourceIndexes: prepared.factSourceIndexes,
            remoteIndexMap,
            day: calendar.context,
            data: input.data,
            current: () =>
              currentOwner() &&
              input.conversationSupplement?.current() !== false,
            reprove: async s => ((await revalidate(s)) ? proven : null),
          })
        : undefined;
    const selection = await selectDailyReportFacts({
      selected,
      consent: input.consent,
      runId,
      facts: recipientFacts?.facts ?? prepared.providerFacts,
      allowAnalysis,
      reportContext: {
        localDate: calendar.context.identity.localDate,
        timeZone: calendar.context.identity.timeZone,
        generationCutoff: calendar.context.generationCutoff,
      },
      includesSystemCalendar: !!external?.facts.length,
      includesMeals: input.conversationSupplement?.includesMeals,
      supplementCurrent: input.conversationSupplement?.current,
      signal: request.signal,
      timeoutMs: input.timeoutMs ?? null,
      deadlineContext: input.deadlineContext,
      dispatchAuthority: input.dispatchAuthority,
      revalidate,
      localDocumentTool,
      remoteTools,
    });
    if (!currentOwner())
      return { status: 'failed' as const, code: 'cancelled' as const };
    if (selection.status === 'selected')
      return {
        status: 'selected' as const,
        selection: recipientFacts
          ? {
              status: 'selected' as const,
              ...remapDailyReportSelection(selection, recipientFacts.indexes),
            }
          : selection,
        snapshot,
        prepared,
        refresh,
        proven,
        currentOwner: () =>
          currentOwner() &&
          sourceCurrent?.() !== false &&
          input.conversationSupplement?.current() !== false,
      };
    // This exact result is emitted only before invokeProductionRequest. All
    // provider/stream failures return directly, without an automatic second send.
    if (
      selection.code !== 'source_revision_changed' ||
      input.conversationSupplement?.current() === false ||
      attempt !== 0 ||
      !refresh ||
      request.signal.aborted
    )
      return selection;
    const current = await observeDailyReportData(
      'daily_report_data_retry_snapshot',
      request.signal,
      () => refresh.read(request.signal),
    );
    if (!current)
      return { status: 'failed' as const, code: 'source_read_failed' as const };
    if (!current.values.length && !input.conversationSupplement?.facts.length)
      return { status: 'failed' as const, code: 'source_unavailable' as const };
    if (external && !(await external.snapshot.revalidate())) return selection;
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
