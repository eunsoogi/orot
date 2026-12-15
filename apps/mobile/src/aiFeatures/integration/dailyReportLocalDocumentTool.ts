import { assertDailyAnalysisContext } from './dailyReportContextBudget';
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
import type { ReportModelFact } from './dailyReportModelAnalysis';
import type { DailyReportOpenNativeDocumentOwner } from './dailyReportTypes';
import {
  dailyQuoteProject,
  dailyScopedReadDispatch,
  prepareDailyDocumentQuoteFlow,
} from './dailyReportDocumentQuoteStage';
import {
  requestedIndex,
  dailyReadAt,
  dailyReadDefinition,
  projectDailyRead,
  type DailyRead,
} from './dailyReportReadPolicy';
type Selected = Extract<SelectedAiResolution, { status: 'ready' }>;

/** Binds optional local reads to the exact staged snapshot and selected local model. */
export function bindDailyReportLocalDocumentTool(input: {
  readonly selected: Selected;
  readonly links?: DailyLinkAccess;
  readonly runId: string;
  readonly snapshot: DailyReportSnapshotResult;
  readonly factSourceIndexes: readonly (readonly number[])[];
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
  const admitted = new Map<number, DailyRead>();
  const available = new Map<DailyRead['name'], number[]>();
  groups.forEach((_, index) => {
    const read = dailyReadAt(snapshot, groups, day, index);
    if (!read) return;
    admitted.set(index, read);
    const indexes = available.get(read.name) ?? [];
    indexes.push(index);
    available.set(read.name, indexes);
  });
  if (!admitted.size) return;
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
  const used: DailyRead[] = [];
  const matches = (fresh: DailyReportSnapshotResult) =>
    used.every(initial => {
      const row = dailyReadAt(fresh, groups, day, initial.index);
      return (
        row?.name === initial.name &&
        row.stamp === initial.stamp &&
        row.span?.text === initial.span?.text
      );
    });
  const dispatch = dailyScopedReadDispatch(
    owns,
    request => assertDailyAnalysisContext(request, selected),
    (...args) => native.dispatch(...args),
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
      );
      let messages = quotes.opening;
      let evidence = facts;
      const readCurrent = async () => {
        const fresh = await input.reprove(signal);
        return !!fresh && matches(fresh) && (!links || (await links.recheck()));
      };
      while (owns(signal)) {
        const tools = [
          ...Array.from(available, ([name, indexes]) =>
            dailyReadDefinition(name, indexes),
          ),
          ...(links?.definitions() ?? []),
        ];
        const offer: LanguageModelRequest = {
          ...request,
          messages: compactSettledDailyLinkIds(messages, linkIds),
          ...(tools.length ? { tools } : {}),
        };
        const response = await dispatch(offer, signal, readCurrent);
        if (!response) return;
        if (response.finishReason !== 'tool_calls') {
          if (used.length) {
            const finalProof = await input.reprove(signal);
            if (
              !finalProof ||
              !owns(signal) ||
              !matches(finalProof) ||
              (links && !(await links.recheck())) ||
              !owns(signal)
            )
              return;
          }
          return { response, facts: evidence };
        }
        const call = response.toolCalls[0];
        const index = requestedIndex(call?.arguments);
        const read = index === undefined ? undefined : admitted.get(index);
        if (
          response.toolCalls.length !== 1 ||
          typeof call?.id !== 'string' ||
          !call.id.trim() ||
          ids.has(call.id) ||
          !read ||
          !tools.some(tool => tool.name === call.name) ||
          facts[read.index]?.role !== 'evidence'
        )
          return;
        // Freeze the validated callback target before any asynchronous read.
        const accepted = {
          id: call.id,
          name: call.name,
          arguments: { index: read.index },
        };
        ids.add(call.id);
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
        messages = [
          ...messages,
          { role: 'assistant', content: '', toolCalls: [accepted] },
          { role: 'tool', toolCallId: accepted.id, result },
        ];
      }
    },
  };
}

export type DailyReportLocalDocumentTool = NonNullable<
  ReturnType<typeof bindDailyReportLocalDocumentTool>
>;
