import type { LanguageModelResponse } from '@orot/model-runtime';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  expectDailySdkDefault,
  type dailyReadAppleProvider,
} from './dailyReadAppleProvider';

/** Finish from an already admitted quotation after a different tool is denied. */
export function settledQuoteThenWrongRead(
  model: ReturnType<typeof dailyReadAppleProvider>,
) {
  const original = model.generate.getMockImplementation()!;
  let stage = 0;
  return async (
    ...args: Parameters<typeof original>
  ): Promise<LanguageModelResponse> => {
    if (++stage < 3) return original(...args);
    const { index, heart } = model.indexes;
    expectDailySdkDefault(args[0], args[2]);
    const wire = serializeAppleRequest(args[0]);
    if (stage === 3) {
      expect(wire.toolNames).toContain('local-personal-records');
      expect(wire.prompt).toContain('exactExcerptQuotes');
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'wrong-after-quote',
            name: 'local-personal-records',
            arguments: { query: '2034-12-31' },
          },
        ],
      };
    }
    expect(stage).toBe(4);
    const issued = wire.nativeToolCalls.at(-1);
    expect(issued).toEqual({
      id: 'wrong-after-quote',
      name: 'local-personal-records',
      arguments: { query: '2034-12-31' },
    });
    expect(wire.nativeToolResults.at(-1)).toMatchObject({
      toolCallId: issued!.id,
      result: {
        evidenceIds: [],
        readMetadata: {
          items: [],
          status: 'out_of_window',
          reason: 'requested_window_outside_daily_report_window',
        },
      },
    });
    return {
      text: JSON.stringify({
        type: 'result',
        value: { indexes: [heart, index] },
      }),
      finishReason: 'complete',
      toolCalls: [],
    };
  };
}
