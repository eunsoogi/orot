import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import {
  providerSuccess,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import { runVisitQuestionWorkflow } from '../workflow';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { now } from '../testSupport/persistenceFixtures';
import { makeProvider, selectedOption } from '../testSupport/workflowFixtures';

const clarification = (clarificationId: string) => ({
  kind: 'clarification',
  clarificationId,
  priority: 'routine',
});
const fact = {
  kind: 'confirmed_fact',
  questionText: '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?',
  rationale: '수면 중 깨어나는 기록을 의료진과 함께 살펴볼 수 있어요.',
  priority: 'routine',
  evidenceIds: ['evidence-1'],
};

test.each([
  'corrects',
  'repeated clarifications',
  'partial mixed',
  'English correction',
  'short correction',
  'repeated invalid text',
  'foreign nested citation',
] as const)(
  'direct seeded Overview structures the actual first and correction requests: %s',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture('sleep');
    try {
      const { provider: base, requests } = makeProvider([]);
      const provider: NativeContextTokenSource = {
        ...base,
        capabilities: {
          ...base.capabilities,
          structuredOutput: true,
          contextWindowTokens: 8192,
        },
        contextTokenCounter: {
          requestPieces: appleRequestPieces,
          countPieces: async pieces =>
            pieces.map(piece =>
              'text' in piece ? Math.ceil(piece.text.length / 8) : 40,
            ),
        },
        async generate(request) {
          const call = requests.push(request) - 1;
          const invalidQuestion =
            mode === 'short correction'
              ? '잠'
              : 'What should I ask about sleep?';
          const invalidForm =
            mode === 'English correction' ||
            mode === 'short correction' ||
            mode === 'repeated invalid text';
          const questions =
            mode === 'foreign nested citation'
              ? [{ ...fact, evidenceIds: ['unapproved-id'] }]
              : invalidForm && (!call || mode === 'repeated invalid text')
                ? [{ ...fact, questionText: invalidQuestion }]
                : call && mode !== 'repeated clarifications'
                  ? mode === 'partial mixed'
                    ? [fact, clarification('careOptions')]
                    : [fact]
                  : [clarification('careOptions'), clarification('followUp')];
          return providerSuccess({
            text: '',
            toolCalls: [],
            finishReason: 'complete',
            structuredOutput: {
              type: 'result',
              // Replicate the actual observed structural mismatch on the first request.
              citations: ['evidence-1'],
              value: { status: 'suggestions', questions },
            },
          });
        },
      };
      const tool = f.prepared.overviewHealthContextTool!;
      const read = jest.fn(
        async (request: Parameters<typeof tool.search>[0]) => {
          const result = await tool.search(request);
          if (mode !== 'partial mixed' || 'status' in result) return result;
          return {
            ...result,
            coverage: result.coverage.map(row => ({
              ...row,
              gaps: ['Partial synthetic coverage'],
            })),
          };
        },
      );
      const { selection, option } = selectedOption(provider, 'on-device');
      const result = await runVisitQuestionWorkflow({
        prepared: {
          ...f.prepared,
          overviewHealthContextTool: { ...tool, search: read },
        },
        selection,
        providerOptions: [
          {
            ...option,
            contextWindowTokens: 8192,
            nativeContextAdmission: true,
          },
        ],
        directOverview: true,
      });
      expect(read).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(mode === 'foreign nested citation' ? 1 : 2);
      if (
        mode === 'English correction' ||
        mode === 'short correction' ||
        mode === 'repeated invalid text'
      )
        expect(JSON.stringify(requests[1]?.messages)).toContain(
          'Rewrite the entire response, preserving only exact current evidence IDs',
        );
      for (const request of requests) {
        const schema = JSON.stringify(request.responseFormat?.schema);
        expect(schema).toContain('confirmed_fact');
        expect(schema).not.toContain('needs_clarification');
        if (mode === 'partial mixed')
          expect(schema).toContain('clarificationId');
        else expect(schema).not.toContain('clarificationId');
        const wire = JSON.stringify(request.messages);
        expect(wire).toContain('at least one distinct confirmed_fact');
        expect(wire).toContain(
          'one short, natural Korean question written in Hangul',
        );
        expect(wire).toContain(
          'exact displayed evidence IDs in its evidenceIds: evidence-1',
        );
      }
      if (
        mode === 'repeated clarifications' ||
        mode === 'repeated invalid text' ||
        mode === 'foreign nested citation'
      ) {
        expect(result.status).toBe('rejected_output');
      } else {
        expect(result.status).toBe('ready');
        if (result.status !== 'ready') throw Error(result.status);
        expect(result.questions[0]?.kind).toBe('confirmed_fact');
        expect(result.questions[0]?.citations[0]?.locator).toMatchObject({
          kind: 'health_context_period',
          topic: 'sleep',
        });
        if (mode === 'partial mixed') {
          expect(result.questions[1]).toMatchObject({
            kind: 'clarification',
            citations: [],
          });
        }
      }
      expect(await f.records.list('visit_question')).toEqual([]);
    } finally {
      f.close();
      jest.useRealTimers();
    }
  },
);
