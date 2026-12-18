import type { DailyReportLocalDocumentTool } from './dailyReportLocalDocumentTool';
import { dailyReportConsentRequest } from './dailyReportConsentRequest';
import * as reportAuth from './dailyReportAuthorizationWait';
import { buildDailyReportModelRequest } from './dailyReportModelRequest';
import {
  dailyAnalysisRequest,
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
  guardProviderAuthorization,
  isExecutionConsentCurrent,
} from '@orot/agent-runtime';
import { observeDailyReportProvider } from './dailyReportProviderObservation';
import type { SelectedAiResolution } from './provider';
import { stableJson } from './evidenceUtils';
import { providerDiagnostic } from '../../providers/diagnostics';
import {
  reportDailyBudgetFailure,
  reportDailyProviderFailure,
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
  revalidate: (signal: AbortSignal) => Promise<boolean>;
}): Promise<
  | { status: 'selected'; indexes: number[]; analysis: ReportModelAnalysis[] }
  | { status: 'failed'; code: Failure }
> {
  if (input.signal.aborted) {
    input.localDocumentTool?.close();
    return { status: 'failed', code: 'cancelled' };
  }
  input.deadlineContext.stage = 'workflow';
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
  const localDocumentTool = input.selected.remoteProcessing
    ? undefined
    : input.localDocumentTool;
  const provider = input.selected.provider;
  const request = dailyAnalysisRequest(
    buildDailyReportModelRequest(input),
    provider,
  );
  const original = stableJson(request);
  const cancelled = () => ({
    status: 'failed' as const,
    code: timeout ? ('timeout' as const) : ('cancelled' as const),
  });
  // Validation diagnostics use fixed tokens; malformed provider text stays local.
  const invalidOutput = () => {
    providerDiagnostic('daily_report', 'validation', 'invalid_output');
    return { status: 'failed' as const, code: 'malformed_output' as const };
  };
  const wait = <T>(operation: Promise<T>) =>
    Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        if (controller.signal.aborted) reject(new Error('cancelled'));
        else
          controller.signal.addEventListener(
            'abort',
            () => reject(new Error('cancelled')),
            { once: true },
          );
      }),
    ]);
  const outbound = dailyReportConsentRequest(
    input.selected,
    input.runId,
    input,
    request,
    controller.signal,
  );
  const consentCurrent = () =>
    input.supplementCurrent?.() !== false &&
    (!input.selected.remoteProcessing ||
      isExecutionConsentCurrent(input.consent, outbound));
  try {
    // Native document dispatch also checks each actual offer, without rewriting consent.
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
        providerDiagnostic('daily_report', 'workflow', 'consent_required');
        return { status: 'failed', code: 'consent_required' };
      }
      if (decision !== 'authorized' || stableJson(request) !== original) {
        providerDiagnostic('daily_report', 'workflow', 'consent_required');
        return { status: 'failed', code: 'consent_required' };
      }
    }
    if (controller.signal.aborted) return cancelled();
    // Consent can remain open while records change; never transmit the old snapshot.
    input.deadlineContext.stage = 'source_read';
    let current = false;
    try {
      current = await wait(input.revalidate(controller.signal));
    } catch {
      if (controller.signal.aborted) return cancelled();
      return { status: 'failed', code: 'source_read_failed' };
    }
    if (!current) return { status: 'failed', code: 'source_revision_changed' };
    if (controller.signal.aborted) return cancelled();
    if (stableJson(request) !== original || !consentCurrent())
      return { status: 'failed', code: 'consent_required' };
    const { observed, partial } = observeDailyReportProvider(provider);
    const guarded = guardProviderAuthorization(
      observed,
      () =>
        !controller.signal.aborted &&
        stableJson(request) === original &&
        consentCurrent(),
      listener =>
        input.consent.subscribeAuthorizationInvalidation?.(
          outbound,
          listener,
        ) ?? (() => {}),
    );
    let response;
    let facts = input.facts;
    input.deadlineContext.stage = 'provider';
    providerDiagnostic('daily_report', 'provider_error', 'started');
    try {
      const result = await wait(
        localDocumentTool
          ? localDocumentTool.run(request, facts, controller.signal)
          : invokeDailyAnalysis(
              guarded.provider,
              request,
              controller.signal,
              input.selected,
            ).then(value => ({ response: value, facts })),
      );
      if (!result) return invalidOutput();
      ({ response, facts } = result);
      providerDiagnostic('daily_report', 'provider_error', 'completed');
    } catch (error) {
      if (controller.signal.aborted) return cancelled();
      if (guarded.wasDenied())
        return { status: 'failed', code: 'consent_required' };
      const budget = dailyReportBudgetBoundary(error);
      if (budget) return reportDailyBudgetFailure(budget);
      providerDiagnostic('daily_report', 'provider_error', 'failed');
      const refused = reportDailyProviderFailure(error);
      return {
        status: 'failed',
        code:
          refused ?? (partial() ? 'partial_stream' : 'provider_unavailable'),
      };
    }
    input.deadlineContext.stage = 'validation';
    if (response.finishReason !== 'complete' || response.toolCalls.length) {
      providerDiagnostic('daily_report', 'validation', 'invalid_output');
      return response.finishReason === 'length_limit'
        ? { status: 'failed', code: 'partial_stream' }
        : { status: 'failed', code: 'malformed_output' };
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
      // Supplemental relationships may inform selection of the existing
      // rows, but never persist model prose derived from a one-time read.
      input.allowAnalysis !== false && !localDocumentTool?.consulted(),
    );
    if (!parsed) return invalidOutput();
    providerDiagnostic('daily_report', 'validation', 'completed');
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
      providerDiagnostic('daily_report', 'provider_error', 'failed');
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
