import { createOverviewVisitRecovery } from '../overviewVisitRecovery';
import type { visitQuestionPromptFor } from '../compactVisitQuestionPrompt';
import type { ConversationToolEvent } from '@orot/agent-runtime';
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
          name: 'local-personal-records',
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

test.each([
  'no event',
  'missing receipt',
  'wrong tool',
  'failed',
  'cancelled',
  'canonical adapter',
  'ordinary chat',
] as const)('generic local ranked-empty is not admitted for %s', mode => {
  const recovery = createOverviewVisitRecovery(
    {
      directOverview: mode !== 'ordinary chat',
      prepared: {
        overviewHealthContextTool:
          mode === 'canonical adapter'
            ? {
                id: 'local-health-context',
                sourceKind: 'personal_record',
                execution: 'local_read_only',
                description: 'synthetic',
                inputSchema: {},
                parseInput: () => undefined,
                search: jest.fn(),
              }
            : undefined,
      },
    },
    false,
  );
  const value = {
    status: 'needs_clarification',
    message: '합성 진료 질문',
  } as const;
  const valid = { status: 'valid', value } as const;
  const task = recovery.task({
    validateResult: () => valid,
  } as unknown as ReturnType<typeof visitQuestionPromptFor>);
  task.validateResult(value, {
    evidence: {
      items: [],
      conflicts: [],
      coverage: [
        {
          sourceKind: 'personal_record',
          returnedCount: 0,
          gaps: [],
          truncated: false,
        },
      ],
    },
  } as unknown as Parameters<typeof task.validateResult>[1]);
  const event: ConversationToolEvent = {
    version: 1,
    operationRunId: 'synthetic-owner',
    callId: 'synthetic-read',
    order: 0,
    toolName:
      mode === 'wrong tool' ? 'local-health-context' : 'local-personal-records',
    status: 'completed',
    inputSummary: { sourceKind: 'personal_record' },
    sources: [],
    ...(mode === 'missing receipt'
      ? {}
      : { resultSummary: { referenceCount: 0 } }),
  };
  const observe = recovery.observe(jest.fn());
  if (mode !== 'no event') observe(event);
  if (mode === 'failed' || mode === 'cancelled')
    observe({ ...event, status: mode });
  // A failed read is reported as unread records, never as absent records.
  if (mode === 'failed')
    expect(recovery.empty(value)).toMatchObject({ recordsUnread: true });
  else expect(recovery.empty(value)).toBeUndefined();
});
