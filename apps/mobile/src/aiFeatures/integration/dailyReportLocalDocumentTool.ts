import { appDataReads } from '../../conversationTools/appDataReads';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import * as continuation from './dailyReportReadContinuation';
import { assertDailyAnalysisContext } from './dailyReportContextBudget';
import { compactSettledDailyLinkIds } from './dailyReportLinkedHistory';
import { dailyLinkSession } from './dailyLinkSession';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { declaredResultTurn } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { withDailyReadGuidance } from './dailyReportModelPrompt';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import {
  dailyQuoteProject,
  prepareDailyDocumentQuoteFlow,
} from './dailyReportDocumentQuoteStage';
import { dailyScopedReadDispatch } from './dailyReportScopedReadDispatch';
import { offerDailyReportTools } from './dailyReportToolOffer';
import {
  executeDailyScopedRead,
  selectDailyDocumentRead,
} from './dailyReportSharedReadExecution';

const MAX_DAILY_TOOL_ROUNDS = 12;

/** Binds shared local reads to the exact staged snapshot and allowlisted Apple on-device owner. */
export function bindDailyReportLocalDocumentTool(
  input: continuation.DailyReportLocalToolInput,
) {
  const { selected, snapshot, day, factSourceIndexes: groups } = input;
  const witness = selected.onDeviceSelectionWitness;
  const allow = continuation.isAllowlistedDailyOnDeviceSelection;
  if (
    !witness ||
    !input.current() ||
    !allow(
      selected,
      isOnDeviceAppDataProvider,
      APPLE_FOUNDATION_MODEL_SELECTION_ID,
    )
  )
    return;
  const { admitted, matches, used } = continuation.dailySnapshotReadSession(
    snapshot,
    groups,
    day,
    [],
  );
  const { definitions, declaredResults: declared } = offerDailyReportTools({
    toolCalling: true,
    remoteProcessing: false,
    hasLinks: Boolean(input.links),
    boundScope: day.identity.key,
    nativeToolIntegerMinimum:
      selected.provider.capabilities.nativeToolIntegerMinimum === true,
  });
  const native =
    admitted.size && definitions.length
      ? input.open({ selected, runId: input.runId, day: day.identity })
      : undefined;
  if (!native) return;
  const retire = () => {
    try {
      native.retire();
    } catch {
      /* retired */
    }
  };
  if (!native.current() || !input.current() || !witness.isCurrent()) {
    retire();
    return;
  }
  let retired = false;
  let dispatched = false;
  const owns = (s: AbortSignal) =>
    !retired &&
    !s.aborted &&
    input.current() &&
    witness.isCurrent() &&
    native.current();
  const links = input.links
    ? dailyLinkSession(input.links, day, snapshot, groups, admitted)
    : undefined;
  const dispatch = dailyScopedReadDispatch(
    owns,
    r => assertDailyAnalysisContext(r, selected),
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
    ) {
      if (dispatched || !owns(signal) || request.tools?.length) return;
      dispatched = true;
      const [ids, linkIds, consumed, quotedSpans] = [
        new Set<string>(),
        new Set<string>(),
        new Set<string>(),
        new Set<number>(),
      ];
      const declaredResults = declaredResultTurn();
      const project = dailyQuoteProject(input.data, signal);
      const spans = [...admitted.values()].flatMap(r => r.span ?? []);
      const quotes = await prepareDailyDocumentQuoteFlow(
        request,
        spans,
        project(snapshot.values),
        { values: snapshot.values, groups },
      );
      let [messages, evidence, rounds] = [quotes.opening, facts, 0];
      const spanReceipt = continuation.dailyDeferredSpanReceipt(admitted);
      const reproveMatches = async () => {
        const renewed = await input.reprove(signal);
        return renewed && owns(signal) && matches(renewed) ? renewed : null;
      };
      const readCurrent = async () =>
        !!(await reproveMatches()) &&
        (!links || (await links.recheck())) &&
        owns(signal);
      while (owns(signal) && rounds++ <= MAX_DAILY_TOOL_ROUNDS) {
        const tools = continuation.openDailyReads(
          definitions,
          declared,
          name =>
            !declaredResults.settled() &&
            !consumed.has(name) &&
            (!links?.isLinkTool(name) || links.isEligible(name)),
        );
        const response = await dispatch(
          {
            ...request,
            messages: compactSettledDailyLinkIds(
              withDailyReadGuidance(messages, tools.length),
              linkIds,
            ),
            ...(tools.length ? { tools } : {}),
          },
          signal,
          readCurrent,
        );
        if (!response) return;
        if (response.finishReason !== 'tool_calls') {
          if (used.length && !(await readCurrent())) return;
          return { response, facts: spanReceipt.forPublication(evidence) };
        }
        const accepted = continuation.exactDailyReadCall(
          response.toolCalls,
          tools,
          ids,
          declared,
        );
        if (!accepted) return;
        const { call, parsed, declared: result } = accepted;
        ids.add(call.id);
        if (result) {
          declaredResults.returned(response.toolCalls[0]!);
          rounds--;
          messages = continuation.appendDailyReadResult(messages, call, result);
          continue;
        }
        const fresh = await reproveMatches();
        if (!fresh) return;
        if (links?.isLinkTool(call.name)) {
          const item = await links.lookup(
            call.name,
            parsed,
            signal,
            () => owns(signal),
            async () => !!(await reproveMatches()),
          );
          if (!item || !owns(signal)) return;
          linkIds.add(call.id);
          quotes.note({ name: call.name, index: 0, result: item });
          messages = continuation.appendDailyReadResult(messages, call, item);
          continue;
        }
        if (call.name === appDataReads.documents) {
          const sel = selectDailyDocumentRead(
            day,
            admitted,
            quotedSpans,
            String(parsed.query ?? ''),
          );
          if (sel.status !== 'span') {
            messages = continuation.appendDailyReadResult(
              messages,
              call,
              sel.result,
            );
            continue;
          }
          used.push(sel.read);
          quotedSpans.add(sel.read.index);
          if (spans.every(s => quotedSpans.has(s.index)))
            consumed.add(appDataReads.documents);
          const q = await quotes.select({
            call,
            span: sel.read.span!,
            evidence,
            project: project(fresh.values),
            current: () => owns(signal),
            dispatch: req => dispatch(req, signal, readCurrent),
          });
          if (!q) return;
          spanReceipt.quote(sel.read.index, q.evidence);
          ({ messages, evidence } = q);
          continue;
        }
        const ex = await executeDailyScopedRead(
          {
            day,
            fresh,
            groups,
            admitted,
            facts: evidence,
            data: input.data,
            signal,
          },
          call.name,
          parsed,
        );
        if (!owns(signal)) return;
        if (ex.reads.length) {
          used.push(...ex.reads);
          consumed.add(call.name);
        }
        quotes.note({ name: call.name, index: 0, result: ex.result });
        messages = continuation.appendDailyReadResult(
          messages,
          call,
          ex.result,
        );
      }
      return undefined;
    },
  };
}
export type DailyReportLocalDocumentTool = NonNullable<
  ReturnType<typeof bindDailyReportLocalDocumentTool>
>;
