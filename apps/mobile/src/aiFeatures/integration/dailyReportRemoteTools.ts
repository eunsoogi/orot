import { dailyDeclaredAnswers } from './dailyReportDeclaredAnswers';
import {
  guardProviderAuthorization,
  type ExecutionConsentPort,
  type OutboundProcessingRequest,
} from '@orot/agent-runtime';
import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
  ToolDefinition,
} from '@orot/model-runtime';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { SelectedAiResolution } from './provider';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import {
  assertDailyAnalysisContext,
  invokeDailyAnalysis,
} from './dailyReportContextBudget';
import {
  appendDailyReadResult,
  dailySnapshotReadSession,
  exactDailyReadCall,
} from './dailyReportReadContinuation';
import { offerDailyReportTools } from './dailyReportToolOffer';
import { executeDailyScopedRead } from './dailyReportSharedReadExecution';

type Selected = Extract<SelectedAiResolution, { status: 'ready' }>;
const MAX_REMOTE_TOOL_ROUNDS = 8;

/**
 * Binds the shared read tools for any remote model that supports tool calling.
 * Daily Summary remote consent covers `local-health-context` and
 * `local-personal-records`; every other read returns its outside-consent
 * result and the report continues. Every covered read is strictly bound to the report day window,
 * remote-safe fact mapping, live consent, and snapshot reproof.
 */
export function bindDailyReportRemoteTools(input: {
  readonly selected: Selected;
  readonly snapshot: DailyReportSnapshotResult;
  readonly factSourceIndexes: readonly (readonly number[])[];
  readonly remoteIndexMap: ReadonlyMap<number, number>;
  readonly day: DailyReportCalendarWindow;
  readonly data: Pick<LocalEvidenceData, 'findIdentifiers'>;
  readonly current: () => boolean;
  readonly reprove: (
    signal: AbortSignal,
  ) => Promise<DailyReportSnapshotResult | null>;
}) {
  const { selected, snapshot, day } = input;
  if (
    !selected.remoteProcessing ||
    !selected.provider.capabilities.toolCalling ||
    !input.current()
  )
    return;
  const groups = input.factSourceIndexes;
  const { definitions, declaredResults: declared } = offerDailyReportTools({
    toolCalling: true,
    remoteProcessing: true,
    hasLinks: false,
    boundScope: day.identity.key,
    nativeToolIntegerMinimum:
      selected.provider.capabilities.nativeToolIntegerMinimum === true,
  });
  if (!definitions.length) return;
  const { admitted, matches, used } = dailySnapshotReadSession(
    snapshot,
    groups,
    day,
    [],
  );

  return {
    initialTools: definitions as readonly ToolDefinition[],
    async run(
      initialRequest: LanguageModelRequest,
      facts: readonly ReportModelFact[],
      nextProvider: () => LanguageModelProvider,
      signal: AbortSignal,
      consentCurrent: () => boolean,
    ): Promise<
      | { response: LanguageModelResponse; facts: readonly ReportModelFact[] }
      | undefined
    > {
      const owns = () => !signal.aborted && input.current() && consentCurrent();
      const ids = new Set<string>();
      const declaredResults = dailyDeclaredAnswers(declared);
      let messages = initialRequest.messages;
      let rounds = 0;
      while (owns() && rounds++ <= MAX_REMOTE_TOOL_ROUNDS) {
        // Once settled, the final step carries no tools at all.
        const tools = declaredResults.settled() ? undefined : definitions;
        const offer: LanguageModelRequest =
          messages === initialRequest.messages
            ? initialRequest
            : { ...initialRequest, messages, tools };
        assertDailyAnalysisContext(offer, selected);
        const response = await invokeDailyAnalysis(
          nextProvider(),
          offer,
          signal,
          selected,
        );
        if (!owns()) return;
        if (response.finishReason !== 'tool_calls') {
          if (used.length) {
            const latest = await input.reprove(signal);
            if (!latest || !owns() || !matches(latest)) return;
          }
          return { response, facts };
        }
        const accepted = exactDailyReadCall(
          response.toolCalls,
          tools ?? [],
          ids,
          declared,
        );
        if (!accepted) return;
        const { call, parsed } = accepted;
        ids.add(call.id);
        if (accepted.declared) {
          rounds -= 1;
          messages = declaredResults.append(
            messages,
            accepted.declared,
            definitions,
          );
          continue;
        }
        const fresh = await input.reprove(signal);
        if (!fresh || !owns() || !matches(fresh)) return;
        const executed = await executeDailyScopedRead(
          {
            day,
            fresh,
            groups,
            admitted,
            facts,
            data: input.data,
            signal,
            remoteIndexMap: input.remoteIndexMap,
          },
          call.name,
          parsed,
        );
        if (!owns()) return;
        if (executed.reads.length) used.push(...executed.reads);
        messages = appendDailyReadResult(messages, call, executed.result);
      }
      return undefined;
    },
  };
}

export type DailyReportRemoteTools = NonNullable<
  ReturnType<typeof bindDailyReportRemoteTools>
>;

/** Mint one fresh single-shot authorization guard per provider dispatch turn. */
export function createDailyGuardedDispatch(
  observed: LanguageModelProvider,
  consent: ExecutionConsentPort,
  outbound: OutboundProcessingRequest,
  isCurrent: () => boolean,
) {
  const guards: ReturnType<typeof guardProviderAuthorization>[] = [];
  return {
    next() {
      const guard = guardProviderAuthorization(
        observed,
        isCurrent,
        listener =>
          consent.subscribeAuthorizationInvalidation?.(outbound, listener) ??
          (() => {}),
      );
      guards.push(guard);
      return guard.provider;
    },
    wasDenied: () => guards.some(guard => guard.wasDenied()),
  };
}

/** Race a promise against an AbortSignal without leaking the abort listener. */
export function raceDailyAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return Promise.race([
    operation,
    new Promise<never>((_, reject) =>
      signal.aborted
        ? reject(new Error('cancelled'))
        : signal.addEventListener(
            'abort',
            () => reject(new Error('cancelled')),
            {
              once: true,
            },
          ),
    ),
  ]);
}
