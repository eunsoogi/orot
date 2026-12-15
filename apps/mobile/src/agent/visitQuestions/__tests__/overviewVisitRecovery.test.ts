import { runVisitQuestionWorkflow } from '../workflow';
import { suggestionOutput } from '../testSupport/responseCorrectionFixtures';
import {
  makeProvider,
  preparedContext,
  selectedOption,
} from '../testSupport/workflowFixtures';

const clarification = JSON.stringify({
  type: 'result',
  value: {
    status: 'needs_clarification',
    message: '진료 목표를 알려 주시겠어요?',
  },
  citations: [],
});
const question =
  '수면 패턴의 변화와 관련해 어떤 점을 관찰하고 기록하면 좋을까요?';

test('an Overview clarification with admitted evidence uses the existing correction and no extra reads', async () => {
  const prepared = preparedContext();
  const { provider, requests } = makeProvider([
    clarification,
    suggestionOutput(question),
  ]);
  const { selection, option } = selectedOption(provider, 'on-device');
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection,
    providerOptions: [option],
    directOverview: true,
  });
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw Error(result.status);
  expect(result.questions[0]?.questionText).toBe(question);
  expect(requests).toHaveLength(2);
  expect(JSON.stringify(requests[1])).toContain('same admitted evidence');
  expect(requests[1]?.tools).toBeUndefined();
  expect(prepared.searchEvidence).not.toHaveBeenCalled();
});

test.each([false, true])(
  'only an admitted successful personal empty read is absence (unavailable=%s)',
  async unavailable => {
    const original = preparedContext();
    const empty = { items: [], conflicts: [], coverage: [] };
    const searchEvidence = jest.fn(async () => ({
      ...original.evidence,
      batch: {
        ...empty,
        coverage: [
          {
            sourceKind: 'personal_record' as const,
            searchedSourceIds: [],
            gaps: unavailable ? ['Synthetic unavailable read'] : [],
            truncated: false,
            resultLimit: 8,
            returnedCount: 0,
            ...(unavailable ? { unavailable: true as const } : {}),
          },
        ],
      },
    }));
    const prepared = {
      ...original,
      evidence: { ...original.evidence, batch: empty },
      searchEvidence,
    };
    const lookup = JSON.stringify({
      text: '',
      toolCalls: [
        {
          id: 'overview-synthetic-read',
          name: 'visit-question-personal-record-search',
          arguments: { query: '합성 수면 기록' },
        },
      ],
      finishReason: 'tool_calls',
    });
    const { provider } = makeProvider([lookup, clarification]);
    const { selection, option } = selectedOption(provider, 'on-device');
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection,
      providerOptions: [option],
      directOverview: true,
    });
    expect(searchEvidence).toHaveBeenCalledTimes(1);
    if (unavailable) expect(result.status).not.toBe('no_evidence');
    else expect(result.status).toBe('no_evidence');
  },
);
