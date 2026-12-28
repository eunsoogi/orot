import type { EvidenceBatch, EvidenceSearchRequest } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import {
  dailyDocumentQuoteOutput,
  dailyDocumentQuoteInstruction,
  dailyQuoteProject,
  selectedDailyDocumentQuotes,
} from './dailyReportDocumentQuoteStage';
import { selectDailyDocumentRead } from './dailyReportSharedReadExecution';
import {
  dailyReadAt,
  DAILY_NO_MATCH_REASON,
  DAILY_OUT_OF_WINDOW_REASON,
  type DailyRead,
} from './dailyReportReadPolicy';
import type { prepareDailyReportTaskEvidence } from './dailyReportTaskEvidence';
import { stableJson } from './evidenceUtils';
import { parseDailyReportToolCall } from './dailyReportToolOffer';

type Seed = NonNullable<ReturnType<typeof prepareDailyReportTaskEvidence>>;

function batch(
  request: EvidenceSearchRequest,
  items: EvidenceBatch['items'],
  gaps: readonly string[] = [],
  conflicts: readonly string[] = [],
): EvidenceBatch {
  return {
    items,
    conflicts,
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [...new Set(items.map(item => item.sourceId))],
        gaps,
        truncated: false,
        resultLimit: request.resultLimit,
        returnedCount: items.length,
      },
    ],
  };
}

/** The page remains deferred until the common graph has consumed one exact
 * native callback with the owned quote schema. No model call occurs here. */
export function createDailyReportGraphDocumentTool(input: {
  day: DailyReportCalendarWindow;
  groups: readonly (readonly number[])[];
  admitted: ReadonlyMap<number, DailyRead>;
  /** Prepared fact index to the ordinal shown to the model. */
  ordinals?: ReadonlyMap<number, number>;
  seed: Seed;
  data: Pick<LocalEvidenceData, 'findIdentifiers'>;
  current(): boolean;
  onNoEvidence?(): void;
  reprove(signal: AbortSignal): Promise<DailyReportSnapshotResult | null>;
}) {
  // Only expose deferred document spans that exist in the model's ordinal map.
  const modelAdmitted = input.ordinals
    ? new Map(
        [...input.admitted].filter(([index]) => input.ordinals!.has(index)),
      )
    : input.admitted;
  const ordinalOf = (canonical: number) =>
    input.ordinals ? input.ordinals.get(canonical) : canonical;
  const quoted = new Set<number>();
  const hasUnreadSpan = () =>
    [...modelAdmitted.values()].some(
      candidate => candidate.span !== undefined && !quoted.has(candidate.index),
    );
  const prepare = async (request: EvidenceSearchRequest) => {
    const { signal } = request;
    const current = () => !signal.aborted && input.current();
    if (!current()) return;
    const choice = selectDailyDocumentRead(
      input.day,
      modelAdmitted,
      quoted,
      String(request.input.query ?? ''),
    );
    if (choice.status !== 'span')
      return {
        batch: {
          ...batch(
            request,
            [],
            [
              choice.status === 'out_of_window'
                ? DAILY_OUT_OF_WINDOW_REASON
                : DAILY_NO_MATCH_REASON,
            ],
          ),
          readMetadata: choice.result as JsonObject,
        },
      };
    const { read } = choice;
    const ordinal = ordinalOf(read.index);
    if (ordinal === undefined) return;
    const expected = read.span!;
    const reprove = async () => {
      if (!current()) return null;
      const latest = await input.reprove(signal);
      if (!current() || !latest) return null;
      const actual = dailyReadAt(latest, input.groups, input.day, read.index);
      return actual?.stamp === read.stamp &&
        stableJson(actual.span) === stableJson(expected)
        ? latest
        : null;
    };
    const fresh = await reprove();
    if (!fresh)
      return {
        batch: batch(request, [], [], ['daily_document_source_changed']),
      };
    const [projected] = await dailyQuoteProject(
      input.data,
      signal,
    )(fresh.values)([expected.text]);
    if (!projected?.text || !current()) return;
    const settle = async (
      response: LanguageModelResponse,
      _signal: AbortSignal,
      checkedEvidence: EvidenceBatch,
    ): Promise<EvidenceBatch | undefined> => {
      if (!(await reprove()) || !current()) return;
      const quotes = selectedDailyDocumentQuotes(response, projected.text);
      if (!quotes) return;
      quoted.add(read.index);
      if (!quotes.length) {
        const remaining = hasUnreadSpan();
        // A valid empty quote is not an analysis. Continue when another checked
        // fact exists or another in-scope page can still be read.
        if (!remaining && checkedEvidence.items.length === 0) {
          input.onNoEvidence?.();
          return;
        }
        return batch(request, [], [DAILY_NO_MATCH_REASON]);
      }
      const original = input.seed.facts[ordinal]?.fact;
      if (original?.undeliveredDocumentEvidence !== true) return;
      const content =
        original.text + '\\n' + JSON.stringify({ exactExcerptQuotes: quotes });
      const item = input.seed.registerProjection(
        ordinal,
        content,
        input.current,
      );
      return item ? batch(request, [item]) : undefined;
    };
    return {
      continuation: {
        format: dailyDocumentQuoteOutput,
        instruction: dailyDocumentQuoteInstruction,
        receipt: { index: ordinal, quoteSelectionPending: true },
        data: { index: ordinal, text: projected.text },
        revalidate: async (proofSignal: AbortSignal) =>
          !proofSignal.aborted && Boolean(await reprove()),
        settle,
      },
    };
  };
  return Object.assign(prepare, {
    isAvailable: () => input.current() && hasUnreadSpan(),
  });
}

/** Retain a one-use continuation in invocation memory, never in the checked
 * batch/checkpoint. A normal empty lookup does not create a model request. */
export function bindDailyReportGraphDocumentTool(
  input: Parameters<typeof createDailyReportGraphDocumentTool>[0],
  definition: import('@orot/model-runtime').ToolDefinition,
) {
  let exhaustedWithoutEvidence = false;
  const prepare = createDailyReportGraphDocumentTool({
    ...input,
    onNoEvidence() {
      exhaustedWithoutEvidence = true;
    },
  });
  type Continuation = NonNullable<
    NonNullable<Awaited<ReturnType<typeof prepare>>>['continuation']
  >;
  const pending = new Map<
    string,
    { batch: EvidenceBatch; continuation: Continuation }
  >();
  const marker = 'daily_document_quote_pending';
  const tool: import('@orot/agent-runtime').EvidenceSearchTool = {
    id: definition.name,
    description: definition.description ?? definition.name,
    inputSchema: definition.inputSchema,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    isAvailable: prepare.isAvailable,
    parseInput: value => parseDailyReportToolCall(definition.name, value),
    async search(request) {
      if (request.signal.aborted || !input.current())
        return { status: 'consent_required' };
      if (pending.has(request.operationKey))
        return batch(request, [], [], ['daily_document_operation_repeated']);
      const result = await prepare(request);
      if (!result || request.signal.aborted || !input.current())
        return { status: 'consent_required' };
      if (result.batch) return result.batch;
      const checked = batch(request, [], [marker]);
      pending.set(request.operationKey, {
        batch: checked,
        continuation: result.continuation,
      });
      return checked;
    },
  };
  return {
    tool,
    exhaustedWithoutEvidence: () => exhaustedWithoutEvidence,
    takeContinuation(request: {
      operationKey: string;
      toolId: string;
      checkedBatch: EvidenceBatch;
      signal: AbortSignal;
    }) {
      if (request.toolId !== tool.id) return;
      const candidate = pending.get(request.operationKey);
      if (!candidate)
        return request.checkedBatch.coverage.some(row =>
          row.gaps.includes(marker),
        )
          ? { status: 'stale_evidence' as const }
          : undefined;
      pending.delete(request.operationKey);
      if (
        request.signal.aborted ||
        !input.current() ||
        stableJson(request.checkedBatch) !== stableJson(candidate.batch)
      )
        return { status: 'stale_evidence' as const };
      return candidate.continuation;
    },
    close() {
      pending.clear();
    },
  };
}
