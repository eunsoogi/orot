import type { LanguageModelResponse } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import type { AppleNativeSchema } from '../../../providers/apple/schema';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { prepareDailyAppleOwnerFixture } from './dailyAppleOwnerFixture';
import { openingDailyMixedIndexes } from './dailyDocumentQuoteExchange';
import { reportObservation } from './dailyReportFailureStageFixtures';

const callbackId = 'synthetic-only-quote';
const completed = {
  text: '',
  finishReason: 'complete' as const,
  toolCalls: [],
};

export const noRelevantQuoteCases = [
  'select existing evidence',
  'cite skipped index in analysis',
  'select skipped index',
  'select foreign index',
  'provider refusal',
  'length limit',
  'invalid range',
  'wrong reply shape',
  'database retired',
  'operation cancelled',
] as const;

/** Script the real owned Apple adapter at its native port without replacing service, evidence or serialization. */
export function scriptDailyNoRelevantQuote(
  {
    bridge,
    controller,
    prefix,
    supplement,
  }: Awaited<ReturnType<typeof prepareDailyAppleOwnerFixture>>,
  runId: string,
  mode: (typeof noRelevantQuoteCases)[number],
) {
  const option = createAppleSelectionOption('available', 8192, true);
  const { provider, modelId } = option;
  const stream = jest.spyOn(bridge, 'stream');
  jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
    status: 'available',
    nativeContextAdmission: true,
    contextWindowTokens: 8192,
  });
  const dispatches: string[] = [];
  let databaseCurrent = true;
  let quoteSchema: AppleNativeSchema | undefined;
  let owned = { observationIndex: -1, documentIndex: -1 };
  const generate = jest
    .spyOn(bridge, 'generate')
    .mockImplementation(
      async (request, _signal, capacity): Promise<LanguageModelResponse> => {
        expect(capacity).toBe(8192);
        expect(takeDailyAppleRequest(request)).toEqual({
          dailyOwner: runId,
          dailyProtection: '1',
        });
        expect(takeDailyAppleRequest(request)).toBeNull();
        const wire = serializeAppleRequest(request);
        const stage = request.responseFormat?.name ?? '';
        dispatches.push(stage);
        if (dispatches.length === 1) {
          expect(wire.toolNames).toContain(appDataReads.documents);
          expect(wire.prompt).not.toContain(supplement);
          owned = openingDailyMixedIndexes(request, reportObservation.concept);
          return {
            ...completed,
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: callbackId,
                name: appDataReads.documents,
                arguments: { index: owned.documentIndex },
              },
            ],
          };
        }
        if (dispatches.length === 2) {
          expect(stage).toBe('DailyDocumentQuoteRanges');
          quoteSchema = wire.nativeResponseSchema;
          expect(wire.toolNames).toEqual([]);
          expect(wire.nativeToolCalls.map(call => call.id)).toEqual([
            callbackId,
          ]);
          expect(wire.nativeToolResults).toEqual([
            {
              toolCallId: callbackId,
              result: {
                index: owned.documentIndex,
                quoteSelectionPending: true,
              },
            },
          ]);
          expect(wire.prompt).toContain(supplement);
          if (mode === 'database retired') databaseCurrent = false;
          if (mode === 'operation cancelled') controller.abort();
          if (mode === 'provider refusal')
            return { ...completed, finishReason: 'content_filtered' };
          if (mode === 'length limit')
            return { ...completed, finishReason: 'length_limit' };
          if (mode === 'invalid range')
            return {
              ...completed,
              structuredOutput: { ranges: [{ start: 0, end: 10000 }] },
            };
          if (mode === 'wrong reply shape')
            return {
              ...completed,
              structuredOutput: { ranges: [], excerpt: 'new prose' },
            };
          return { ...completed, structuredOutput: { ranges: [] } };
        }
        expect(dispatches).toHaveLength(3);
        expect(stage).toBe('DailyReportResult');
        expect(wire.toolNames).not.toContain(appDataReads.documents);
        expect(wire.nativeToolCalls).toEqual([]);
        expect(wire.nativeToolResults).toEqual([]);
        expect(wire.prompt).toContain('selectableAsEvidence');
        expect(wire.prompt).not.toContain(supplement);
        expect(wire.prompt).not.toContain(prefix);
        expect(wire.prompt).not.toContain(callbackId);
        return {
          ...completed,
          structuredOutput: {
            indexes: [
              mode === 'select skipped index'
                ? owned.documentIndex
                : mode === 'select foreign index'
                  ? 9999
                  : owned.observationIndex,
            ],
            ...(mode === 'cite skipped index in analysis'
              ? {
                  analysis: [
                    {
                      kind: 'interpretation',
                      text: 'Unsupported summary.',
                      evidenceIndexes: [owned.documentIndex],
                    },
                  ],
                }
              : {}),
          },
        };
      },
    );
  return {
    option,
    provider,
    modelId,
    stream,
    generate,
    dispatches,
    databaseCurrent: () => databaseCurrent,
    quoteSchema: () => quoteSchema,
  };
}
