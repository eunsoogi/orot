import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { dailyQuoteRangeReply } from './dailyDocumentQuoteExchange';
import { singleObservationCall } from './dailyReadAppleProvider';

export const preview = 'A'.repeat(500);
export const tail = 'Synthetic supplementary note.';
export const runId = 'synthetic-daily-document-run';
export const final: LanguageModelResponse = {
  text: '',
  structuredOutput: { type: 'result', value: { indexes: [0] } },
  finishReason: 'complete',
  toolCalls: [],
};
export const noAdmission = [
  'pcc',
  'arbitrary-model',
  'wrong-option-model',
  'wrong-option-provider',
] as const;

export const dailyDocumentToolCases = [
  'local',
  'health-only',
  'old-date',
  'deleted',
  'retired',
  'wrong-index',
  ...noAdmission,
] as const;

/** Script the bridge only; the real graph retains ownership and scopes every read. */
export function ownDailyNativeDocumentFixture({
  database,
  excerptId,
  mode,
  retire,
  requests,
}: {
  database: SqlDatabase;
  excerptId: string;
  mode: (typeof dailyDocumentToolCases)[number];
  retire(): void;
  requests: LanguageModelRequest[];
}) {
  let selectedIndex: number | undefined;
  const dispatch = async (
    request: LanguageModelRequest,
    _requestId: string,
    capacity?: number,
  ): Promise<LanguageModelResponse> => {
    expect(capacity).toBeUndefined();
    expect(takeDailyAppleRequest(request)).toEqual({
      dailyOwner: runId,
      dailyProtection: '7',
    });
    expect(takeDailyAppleRequest(request)).toBeNull();
    const wire = serializeAppleRequest(request);
    expect(wire.nativeResponseSchema?.kind).toBe('object');
    requests.push(request);
    if (mode === 'health-only') {
      if (requests.length === 2) return final;
      return singleObservationCall();
    }
    if (mode === 'old-date') {
      expect(request.tools?.map(t => t.name)).toEqual([
        'local-health-context',
        'local-personal-records',
      ]);
      expect(JSON.stringify(request)).not.toContain(tail);
      return final;
    }
    if (request.responseFormat?.name === 'DailyDocumentQuoteRanges')
      return dailyQuoteRangeReply(request, tail, final);
    if (requests.length === 3)
      return {
        ...final,
        text: '',
        structuredOutput: {
          type: 'result',
          value: { indexes: [selectedIndex!] },
        },
      };
    const admitted = request.messages.find(message => message.role === 'user');
    if (admitted?.role !== 'user' || typeof admitted.content !== 'string')
      throw new Error('Missing original Daily prompt.');
    const facts: { index: number; text: string }[] = JSON.parse(
      admitted.content,
    ).facts;
    selectedIndex = facts.find(fact =>
      fact.text.includes('"textRequiresRead":true'),
    )?.index;
    if (selectedIndex === undefined)
      throw new Error('Missing already admitted document fact.');
    if (mode === 'deleted')
      await createRecordRepository(database).delete('evidence_span', excerptId);
    if (mode === 'retired') retire();
    return {
      text: '',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: 'synthetic-native-call',
          name: 'local-medical-documents',
          arguments:
            mode === 'wrong-index'
              ? ({ query: '' } as never)
              : { query: 'Synthetic summary' },
        },
      ],
    };
  };
  return { dispatch, selectedIndex: () => selectedIndex };
}
