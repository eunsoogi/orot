import { materialConceptWord } from '../materialWords';
import type {
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { pastHistoryWords } from './pastHistorySearchFixture';

export const pastHistoryQuery = '합성 기록';

/** The answer of the personal record lookup as the model would receive it. */
export async function lookUp(
  tools: readonly EvidenceSearchTool[],
  period?: Pick<
    EvidenceSearchRequest['allowedScope'],
    'timeRange' | 'localDays'
  >,
) {
  const tool = tools.find(({ id }) => id === appDataReads.personal)!;
  const result = await tool.search({
    operationRunId: 'synthetic-run',
    operationKey: 'synthetic-lookup',
    input: { query: pastHistoryQuery },
    allowedScope: {
      sourceKinds: ['personal_record'],
      ...period,
    },
    resultLimit: 8,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  });
  if ('status' in result) throw new Error('Expected a local read.');
  return {
    text: result.items.map(item => item.content).join('\n'),
    gaps: result.coverage.flatMap(({ gaps }) => gaps),
  };
}

export const everything = {
  confirmed: true,
  typed: true,
  note: true,
  measurement: true,
};
export const nothing: typeof everything = {
  confirmed: false,
  typed: false,
  note: false,
  measurement: false,
};
export const expectWords = (text: string, expected: typeof everything) =>
  expect({
    confirmed: text.includes(pastHistoryWords.confirmed),
    typed: text.includes(pastHistoryWords.typed),
    note: text.includes(pastHistoryWords.note),
    measurement: [
      // The index keeps the stored name and a model reads the word of the app.
      pastHistoryWords.measurement,
      materialConceptWord(pastHistoryWords.measurement),
    ].some(name => text.includes(name)),
  }).toEqual(expected);
