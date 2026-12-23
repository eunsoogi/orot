import type { DailyReportLocalDocumentTool } from './dailyReportLocalDocumentTool';
import {
  createDailyGuardedDispatch,
  raceDailyAbort,
  type DailyReportRemoteTools,
} from './dailyReportRemoteTools';
import { buildDailyReportModelRequest as buildRequest } from './dailyReportModelRequest';
import { dailyReportConsentRequest } from './dailyReportConsentRequest';
import * as reportAuth from './dailyReportAuthorizationWait';
import {
  dailyAnalysisRequest,
  dailyReportOutputControls,
  invokeDailyAnalysis,
  fitsDailyAnalysisContext,
  dailyReportBudgetBoundary,
} from './dailyReportContextBudget';
import type { DailyReportDispatchAuthority } from './dailyReportDispatchAuthority';
import {
  parseReportModelResponse,
  type ReportModelFact,
  type ReportModelContext,
  type ReportModelAnalysis,
} from './dailyReportModelAnalysis';
import {
  type ConsentDecision,
  type ExecutionConsentPort,
  isExecutionConsentCurrent,
} from '@orot/agent-runtime';
import { observeDailyReportProvider } from './dailyReportProviderObservation';
import type { SelectedAiResolution } from './provider';
import { stableJson } from './evidenceUtils';
import {
  reportDailyBudgetFailure,
  reportDailyModelDiagnostic,
  reportDailyProviderFailure,
  reportDailyOutputUnavailable,
} from './dailyReportFailureDiagnostics';
import type {
  DailyReportDeadlineContext,
  DailyReportModelFailureCode as Failure,
} from './dailyReportTypes';
type Selected = Extract<SelectedAiResolution, { status: 'ready' }>;
/** The exact approved payload is dispatched once; late provider results never become a completion. */
export async function selectDailyReportFacts(input: {
  selected: Selected;
  consent: ExecutionConsentPort;
  runId: string;
  facts: readonly ReportModelFact[];
  allowAnalysis?: boolean;
  reportContext?: ReportModelContext;
  includesSystemCalendar?: boolean;
  includesMeals?: boolean;
  supplementCurrent?: () => boolean;
  signal: AbortSignal;
  timeoutMs: number | null;
  deadlineContext: DailyReportDeadlineContext;
  dispatchAuthority?: DailyReportDispatchAuthority;
  localDocumentTool?: DailyReportLocalDocumentTool;
  remoteTools?: DailyReportRemoteTools;
  revalidate: (signal: AbortSignal) => Promise<boolean>;
}): Promise<
  | { status: 'selected'; indexes: number[]; analysis: ReportModelAnalysis[] }
  | { status: 'failed'; code: Failure }
> {
  const fail = (code: Failure) => ({ status: 'failed' as const, code });
  if (input.signal.aborted) {
    input.localDocumentTool?.close();
    return fail('cancelled');
  }
  input.deadlineContext.stage = 'workflow';
  const { provider, remoteProcessing } = input.selected;
  const output = dailyReportOutputControls(input.selected);
  if ('errorCode' in output) {
    input.localDocumentTool?.close();
    return reportDailyOutputUnavailable(output.errorCode);
  }
  const controller = new AbortController();
  let timeout = false;
  let authorizationRetained = false;
  const stop = () => controller.abort();
  input.signal.addEventListener('abort', stop, { once: true });
  const timer = reportAuth.reportProcessingDeadline(
    input.deadlineContext,
    () => {
      timeout = true;
      stop();
    },
    input.timeoutMs,
  );
  const localDocumentTool = remoteProcessing
    ? undefined
    : input.localDocumentTool;
  const remoteTools = remoteProcessing ? input.remoteTools : undefined;
  const request = dailyAnalysisRequest(
    buildRequest({ ...input, tools: remoteTools?.initialTools }),
    output,
  );
  const original = stableJson(request);
  const cancelled = () => fail(timeout ? 'timeout' : 'cancelled');
  const invalidOutput = () => {
    reportDailyModelDiagnostic('validation', 'invalid_output');
    return fail('malformed_output');
  };
  const wait = <T>(operation: Promise<T>) =>
    raceDailyAbort(operation, controller.signal);
  const outbound = dailyReportConsentRequest(
    input.selected,
    input.runId,
    input,
    request,
    controller.signal,
  );
  const consentCurrent = () =>
    input.supplementCurrent?.() !== false &&
    (!remoteProcessing || isExecutionConsentCurrent(input.consent, outbound));
  try {
    if (controller.signal.aborted) return cancelled();
    const fits = () => fitsDailyAnalysisContext(request, input.selected);
    if (!localDocumentTool && !fits())
      return reportDailyBudgetFailure('admission');
    if (input.selected.remoteProcessing) {
      input.deadlineContext.stage = 'consent';
      let decision: ConsentDecision;
      try {
        decision = await wait(
          reportAuth
            .reportConsent(input.consent, input.deadlineContext)
            .authorize(outbound),
        );
      } catch {
        if (controller.signal.aborted) return cancelled();
        reportDailyModelDiagnostic('workflow', 'consent_required');
        return fail('consent_required');
      }
      if (decision !== 'authorized' || stableJson(request) !== original) {
        reportDailyModelDiagnostic('workflow', 'consent_required');
        return fail('consent_required');
      }
    }
    if (controller.signal.aborted) return cancelled();
    // Consent can remain open while records change; never transmit the old snapshot.
    input.deadlineContext.stage = 'source_read';
    let current = false;
    try {
      current = await wait(input.revalidate(controller.signal));
    } catch {
      return controller.signal.aborted
        ? cancelled()
        : fail('source_read_failed');
    }
    if (!current) return fail('source_revision_changed');
    if (controller.signal.aborted) return cancelled();
    if (stableJson(request) !== original || !consentCurrent())
      return fail('consent_required');
    const { observed, partial } = observeDailyReportProvider(provider);
    const guarded = createDailyGuardedDispatch(
      observed,
      input.consent,
      outbound,
      () =>
        !controller.signal.aborted &&
        stableJson(request) === original &&
        consentCurrent(),
    );
    let response;
    let facts = input.facts;
    input.deadlineContext.stage = 'provider';
    reportDailyModelDiagnostic('provider_error', 'started');
    try {
      const dispatch = localDocumentTool
        ? localDocumentTool.run(request, facts, controller.signal)
        : remoteTools
          ? remoteTools.run(
              request,
              facts,
              guarded.next,
              controller.signal,
              consentCurrent,
            )
          : invokeDailyAnalysis(
              guarded.next(),
              request,
              controller.signal,
              input.selected,
            ).then(value => ({ response: value, facts }));
      const result = await wait(dispatch);
      if (!result) return invalidOutput();
      ({ response, facts } = result);
      reportDailyModelDiagnostic('provider_error', 'completed');
    } catch (error) {
      if (controller.signal.aborted) return cancelled();
      if (guarded.wasDenied()) return fail('consent_required');
      const budget = dailyReportBudgetBoundary(error);
      if (budget) return reportDailyBudgetFailure(budget);
      reportDailyModelDiagnostic('provider_error', 'failed');
      const refused = reportDailyProviderFailure(error);
      return fail(
        refused ?? (partial() ? 'partial_stream' : 'provider_unavailable'),
      );
    }
    input.deadlineContext.stage = 'validation';
    if (response.finishReason !== 'complete' || response.toolCalls.length) {
      reportDailyModelDiagnostic('validation', 'invalid_output');
      return fail(
        response.finishReason === 'length_limit'
          ? 'partial_stream'
          : 'malformed_output',
      );
    }
    let value: unknown;
    try {
      value = response.structuredOutput ?? JSON.parse(response.text);
    } catch {
      return invalidOutput();
    }
    const parsed = parseReportModelResponse(
      value,
      facts,
      // Supplemental reads may inform selection but never persist derived model prose.
      input.allowAnalysis !== false && !localDocumentTool?.consulted(),
    );
    if (!parsed) return invalidOutput();
    reportDailyModelDiagnostic('validation', 'completed');
    input.deadlineContext.stage = 'workflow';
    if (input.selected.remoteProcessing && input.dispatchAuthority)
      authorizationRetained = input.dispatchAuthority.retain(
        input.consent,
        outbound,
        () =>
          !controller.signal.aborted &&
          stableJson(request) === original &&
          consentCurrent(),
        () => controller.abort(),
      );
    return { status: 'selected', ...parsed };
  } catch (error) {
    if (!controller.signal.aborted) {
      reportDailyModelDiagnostic('provider_error', 'failed');
      reportDailyProviderFailure(error);
    }
    return controller.signal.aborted
      ? cancelled()
      : { status: 'failed', code: 'provider_unavailable' };
  } finally {
    localDocumentTool?.close();
    timer.dispose();
    input.signal.removeEventListener('abort', stop);
    if (!authorizationRetained) controller.abort();
  }
}
