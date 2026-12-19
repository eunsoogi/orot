import { ANALYSIS_CONTEXT_TOKENS } from '@orot/agent-runtime';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import {
  appendDailyReadResult,
  dailySnapshotReadSession,
  deniedDailyReadIndex,
  exactDailyReadCall,
  dailyDeferredSpanReceipt,
} from './dailyReportReadContinuation';
import {
  assertDailyAnalysisContext,
  dailyNativeContextWindow,
} from './dailyReportContextBudget';
import { compactSettledDailyLinkIds } from './dailyReportLinkedHistory';
import { dailyLinkSession, type DailyLinkAccess } from './dailyLinkSession';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import type { SelectedAiResolution } from './provider';
import { withDailyReadGuidance } from './dailyReportModelPrompt';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import type { DailyReportOpenNativeDocumentOwner } from './dailyReportTypes';
import {
  dailyQuoteProject,
  prepareDailyDocumentQuoteFlow,
} from './dailyReportDocumentQuoteStage';
import { dailyScopedReadDispatch } from './dailyReportScopedReadDispatch';
import { dailyReadDefinition, projectDailyRead } from './dailyReportReadPolicy';
type Selected = Extract<SelectedAiResolution, { status: 'ready' }>;
/** Binds optional local reads to the exact staged snapshot and selected local model. */
export function bindDailyReportLocalDocumentTool(input: {
  readonly selected: Selected;
  readonly links?: DailyLinkAccess;
  readonly runId: string;
  readonly snapshot: DailyReportSnapshotResult;
  readonly factSourceIndexes: readonly (readonly number[])[];
  readonly alreadyProjectedObservationIndexes?: readonly number[];
  readonly day: DailyReportCalendarWindow;
  readonly data: Pick<LocalEvidenceData, 'findIdentifiers'>;
  readonly current: () => boolean;
  readonly reprove: (
    signal: AbortSignal,
  ) => Promise<DailyReportSnapshotResult | null>;
  readonly open: DailyReportOpenNativeDocumentOwner;
}) {
  const { selected, snapshot, day } = input;
  const witness = selected.onDeviceSelectionWitness;
  if (
    selected.remoteProcessing ||
    !isOnDeviceAppDataProvider(selected.provider.id) ||
    !selected.provider.capabilities.toolCalling ||
    selected.option.privacyBoundary !== 'on-device' ||
    selected.option.availability.status !== 'available' ||
    selected.option.provider !== selected.provider ||
    selected.modelId !== APPLE_FOUNDATION_MODEL_SELECTION_ID ||
    selected.option.modelId !== selected.modelId ||
    selected.selection.providerId !== selected.provider.id ||
    selected.selection.modelId !== selected.modelId ||
    !witness?.isCurrent() ||
    !input.current()
  )
    return;
  const groups = input.factSourceIndexes;
  // On the verified analysis route, identical observation text already in
  // the initial facts is current evidence, not a second model read.
  const reads = dailySnapshotReadSession(
    snapshot,
    groups,
    day,
    dailyNativeContextWindow(selected) === ANALYSIS_CONTEXT_TOKENS
      ? (input.alreadyProjectedObservationIndexes ?? [])
      : [],
  );
  if (!reads.admitted.size) return;
  const { admitted, available, matches, used } = reads;
  const native = input.open({
    selected,
    runId: input.runId,
    day: day.identity,
  });
  if (!native) return;
  const retire = () => {
    try {
      native.retire();
    } catch {
      // No retry or fallback can revive a retired native owner.
    }
  };
  if (!native.current() || !input.current() || !witness.isCurrent()) {
    retire();
    return;
  }
  let retired = false;
  let dispatched = false;
  const owns = (signal: AbortSignal) =>
    !retired &&
    !signal.aborted &&
    input.current() &&
    witness.isCurrent() &&
    native.current();
  const links = input.links
    ? dailyLinkSession(input.links, day, snapshot, groups, admitted)
    : undefined;
  const dispatch = dailyScopedReadDispatch(
    owns,
    request => assertDailyAnalysisContext(request, selected),
    (...args) => native.dispatch(...args),
    selectedAppleReportContext(selected) !== undefined,
  );
  return {
    consulted: () => links?.consulted() === true,
    close() {
      if (retired) return;
      links?.close();
      retired = true;
      retire();
    },
    async run(
      request: LanguageModelRequest,
      facts: readonly ReportModelFact[],
      signal: AbortSignal,
    ): Promise<
      | { response: LanguageModelResponse; facts: readonly ReportModelFact[] }
      | undefined
    > {
      if (dispatched || !owns(signal) || request.tools?.length) return;
      dispatched = true;
      const ids = new Set<string>();
      const linkIds = new Set<string>();
      const project = dailyQuoteProject(input.data, signal);
      const quotes = await prepareDailyDocumentQuoteFlow(
        request,
        [...admitted.values()].flatMap(read => (read.span ? [read.span] : [])),
        project(snapshot.values),
        { values: snapshot.values, groups },
      );
      let messages = quotes.opening;
      let evidence = facts;
      let correction: 'unused' | 'awaiting' | 'consumed' = 'unused';
      const spanReceipt = dailyDeferredSpanReceipt(admitted);
      const readCurrent = async () => {
        const fresh = await input.reprove(signal);
        if (!fresh || !owns(signal) || !matches(fresh)) return false;
        return (!links || (await links.recheck())) && owns(signal);
      };
      while (owns(signal)) {
        const tools = [
          ...Array.from(available, ([name, indexes]) =>
            dailyReadDefinition(name, indexes),
          ),
          ...(correction === 'awaiting' ? [] : (links?.definitions() ?? [])),
        ];
        const guided = withDailyReadGuidance(messages, tools.length);
        const offer: LanguageModelRequest = {
          ...request,
          messages: compactSettledDailyLinkIds(guided, linkIds),
          ...(tools.length ? { tools } : {}),
        };
        const response = await dispatch(offer, signal, readCurrent);
        if (!response) return;
        if (response.finishReason !== 'tool_calls') {
          if (used.length && !(await readCurrent())) return;
          return {
            response,
            facts: spanReceipt.forPublication(evidence),
          };
        }
        const accepted = exactDailyReadCall(response.toolCalls, tools, ids);
        if (!accepted) return;
        const { index } = accepted.arguments;
        ids.add(accepted.id);
        const canonical = [...available].find(
          ([name]) => name === accepted.name,
        )?.[1];
        if (canonical && !canonical.includes(index)) {
          if (correction !== 'unused') return;
          correction = 'awaiting';
          spanReceipt.deny(index);
          messages = appendDailyReadResult(
            messages,
            accepted,
            deniedDailyReadIndex,
          );
          continue;
        }
        const read = admitted.get(index);
        if (!read || facts[index]?.role !== 'evidence') return;
        if (correction === 'awaiting') {
          if (!canonical) return;
          // The correction consumed the denial pair. It is not later evidence.
          messages = messages.slice(0, -2);
          correction = 'consumed';
        }
        used.push(read);
        const fresh = await input.reprove(signal);
        if (!fresh || !owns(signal) || !matches(fresh)) return;
        const base = accepted.name === read.name;
        if (base && !available.delete(read.name)) return;
        if (base && read.span) {
          const quotation = await quotes.select({
            call: accepted,
            span: read.span,
            evidence,
            project: project(fresh.values),
            current: () => owns(signal),
            dispatch: quote => dispatch(quote, signal, readCurrent),
          });
          if (!quotation) return;
          spanReceipt.quote(read.index, quotation.evidence);
          ({ messages, evidence } = quotation);
          continue;
        }
        const item = !base
          ? await links?.lookup(
              accepted.name,
              read.index,
              signal,
              () => owns(signal),
              async () => {
                const renewed = await input.reprove(signal);
                return !!renewed && matches(renewed);
              },
            )
          : await projectDailyRead(
              read,
              fresh,
              groups,
              input.data,
              signal,
              facts[read.index]?.text,
            );
        if (!item || !owns(signal)) return;
        if (!base) linkIds.add(accepted.id);
        const result = base ? { items: [item] } : item;
        quotes.note({ name: accepted.name, index: read.index, result });
        messages = appendDailyReadResult(messages, accepted, result);
      }
    },
  };
}
export type DailyReportLocalDocumentTool = NonNullable<
  ReturnType<typeof bindDailyReportLocalDocumentTool>
>;
