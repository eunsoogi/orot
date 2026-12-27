import { materialConceptWord } from '../materialWords';
import { streamFromComplete } from './streamFromComplete';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { createRecordRepository } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { prepareDailyAppleOwnerFixture } from './dailyAppleOwnerFixture';
import { dailyQuoteRangeReply } from './dailyDocumentQuoteExchange';
import { reportObservation } from './dailyReportFailureStageFixtures';
import {
  selectedFixtureDocument,
  unreadDocumentWriterSelection,
  type NoQuoteMode,
} from './dailyUnreadDocumentQuoteFixture';

const callbackId = 'synthetic-only-quote';
const done = {
  text: '',
  finishReason: 'complete' as const,
  toolCalls: [],
};

function requestFacts(request: LanguageModelRequest) {
  const entry = request.messages.find(message => message.role === 'user');
  if (entry?.role !== 'user' || typeof entry.content !== 'string')
    throw new Error('No synthetic writer facts.');
  return (
    JSON.parse(entry.content) as {
      facts: readonly {
        index: number;
        text: string;
        evidenceIds?: readonly string[];
      }[];
    }
  ).facts;
}

/** Run the signed native-shaped adapter by scripting only its isolated native port. */
export function scriptDailyNoRelevantQuote(
  {
    bridge,
    controller,
    prefix,
    supplement,
    excerpt,
  }: Awaited<ReturnType<typeof prepareDailyAppleOwnerFixture>>,
  records: ReturnType<typeof createRecordRepository>,
  runId: string,
  mode: NoQuoteMode,
) {
  const option = createAppleSelectionOption('available', 8192, true);
  const { provider, modelId } = option;
  const authorizer = jest.fn();
  let selectionCurrent = true;
  let databaseCurrent = true;
  jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
    status: 'available',
    nativeContextAdmission: true,
    contextWindowTokens: 8192,
  });
  const stream = streamFromComplete(bridge);
  const scopes: string[] = [];
  let observation = -1;
  let document = -1;
  let parent: number | undefined;
  let writerTools: readonly string[] = [];
  let quoteSchema: ReturnType<
    typeof serializeAppleRequest
  >['nativeResponseSchema'];
  const generate = jest
    .spyOn(bridge, 'generate')
    .mockImplementation(
      async (request, _signal, capacity): Promise<LanguageModelResponse> => {
        expect(capacity).toBeUndefined();
        expect(request.maxOutputTokens).toBeUndefined();
        expect(takeDailyAppleRequest(request)).toEqual({
          dailyOwner: runId,
          dailyProtection: '1',
        });
        expect(takeDailyAppleRequest(request)).toBeNull();
        const wire = serializeAppleRequest(request);
        const stage = request.responseFormat?.name ?? '';
        scopes.push(stage);
        if (scopes.length === 1) {
          expect(wire.toolNames).toContain(appDataReads.documents);
          expect(wire.prompt).not.toContain(supplement);
          const facts = requestFacts(request);
          observation =
            facts.find(fact =>
              fact.text.includes(
                materialConceptWord(reportObservation.concept),
              ),
            )?.index ?? -1;
          if (mode !== 'underlying document is the only evidence')
            expect(observation).toBeGreaterThanOrEqual(0);
          else expect(observation).toBe(-1);
          const deferred = selectedFixtureDocument(facts, mode);
          if (!deferred)
            throw new Error('Missing true owned deferred excerpt.');
          document = deferred.index;
          parent = (JSON.parse(deferred.text) as { parentFact?: number })
            .parentFact;
          return {
            ...done,
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: callbackId,
                name: appDataReads.documents,
                arguments: { query: 'document_excerpt' },
              },
            ],
          };
        }
        if (scopes.length === 2) {
          expect(stage).toBe('DailyDocumentQuoteRanges');
          expect(wire.toolNames).toEqual([]);
          quoteSchema = wire.nativeResponseSchema;
          expect(wire.nativeToolCalls.map(call => call.id)).toEqual([
            callbackId,
          ]);
          expect(wire.nativeToolResults).toEqual([
            {
              toolCallId: callbackId,
              result: { index: document, quoteSelectionPending: true },
            },
          ]);
          expect(wire.prompt).toContain(supplement);
          if (mode === 'valid nonempty quote')
            return dailyQuoteRangeReply(request, supplement, done);
          if (mode === 'actual source deletion')
            await records.delete('evidence_span', excerpt.id);
          if (mode === 'selected owner withdrawn') selectionCurrent = false;
          if (mode === 'database retired during the quote')
            databaseCurrent = false;
          if (mode === 'operation cancelled') controller.abort();
          if (mode === 'typed provider refusal')
            throw Object.assign(new Error('synthetic typed refusal'), {
              code: 'SAFETY_REFUSAL',
            });
          if (mode === 'unfinished quote')
            return { ...done, finishReason: 'length_limit' };
          if (mode === 'invalid range')
            return {
              ...done,
              structuredOutput: { ranges: [{ start: 0, end: 10000 }] },
            };
          if (mode === 'malformed empty reply')
            return {
              ...done,
              structuredOutput: {
                ranges: [],
                excerpt: 'synthetic unsupported prose',
              },
            };
          return { ...done, structuredOutput: { ranges: [] } };
        }
        expect(scopes).toHaveLength(3);
        if (mode === 'unfinished quote') {
          expect(stage).toBe('DailyDocumentQuoteRanges');
          return { ...done, finishReason: 'length_limit' };
        }
        expect(stage).toBe('task_response');
        writerTools = wire.toolNames;
        expect(wire.nativeToolCalls).toEqual([]);
        expect(wire.nativeToolResults).toEqual([]);
        expect(wire.prompt).not.toContain(callbackId);
        expect(wire.prompt).not.toContain(prefix);
        if (mode === 'valid nonempty quote')
          expect(wire.prompt).toContain(supplement);
        else {
          expect(wire.prompt).not.toContain(supplement);
          const facts = requestFacts(request);
          const deferred = facts.find(fact => fact.index === document);
          expect(deferred).toBeDefined();
          expect(deferred?.evidenceIds).toBeUndefined();
          if (parent !== undefined) {
            const metadata = facts.find(fact => fact.index === parent);
            expect(metadata).toBeDefined();
            expect(metadata?.evidenceIds).toBeUndefined();
          }
        }
        if (mode === 'select owning document metadata' && parent === undefined)
          throw new Error(
            'Expected the actual owning document metadata index.',
          );
        return {
          ...done,
          structuredOutput: {
            type: 'result',
            value: {
              indexes: unreadDocumentWriterSelection(
                requestFacts(request),
                mode,
              ) ?? [
                mode === 'select skipped index'
                  ? document
                  : mode === 'select owning document metadata'
                    ? parent!
                    : mode === 'select foreign index'
                      ? 9999
                      : observation,
                ...(mode === 'valid nonempty quote' ? [document] : []),
              ],
              ...(mode === 'cite skipped index in analysis'
                ? {
                    analysis: [
                      {
                        kind: 'interpretation',
                        text: 'Unsupported summary.',
                        evidenceIndexes: [document],
                      },
                    ],
                  }
                : {}),
            },
          },
        };
      },
    );
  const resolveSelected = jest.fn(async () => ({
    status: 'ready' as const,
    option,
    provider,
    modelId,
    selection: { providerId: provider.id, modelId },
    recipient: 'on-device',
    remoteProcessing: false,
    onDeviceSelectionWitness: {
      isCurrent: () => selectionCurrent,
      subscribe: () => () => {},
    },
  }));
  return {
    authorizer,
    stream,
    scopes,
    generate,
    resolveSelected,
    schema: () => quoteSchema,
    writerToolNames: () => writerTools,
    databaseCurrent: () => databaseCurrent,
  };
}
