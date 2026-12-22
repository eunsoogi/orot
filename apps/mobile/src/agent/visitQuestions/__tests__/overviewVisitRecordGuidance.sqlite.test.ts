import { providerDiagnostic } from '../../../providers/diagnostics';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import {
  providerSuccess,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import { runVisitQuestionWorkflow } from '../workflow';
import { NO_SUPPORTED_OVERVIEW_VISIT_TOPIC } from '../completeOverviewVisitContract';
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

const modes = [
  'corrects',
  'repeated clarifications',
  'partial mixed',
  'English correction',
  'short correction',
  'repeated invalid text',
  'foreign nested citation',
  'unknown quantity correction',
  'rationale quantity correction',
  'repeated unknown quantity',
] as const;

function questionsFor(mode: (typeof modes)[number], call: number) {
  if (mode === 'foreign nested citation')
    return [{ ...fact, evidenceIds: ['unapproved-id'] }];
  if (
    mode === 'repeated invalid text' ||
    (!call && mode === 'English correction')
  )
    return [{ ...fact, questionText: 'What should I ask about sleep?' }];
  if (!call && mode === 'short correction')
    return [{ ...fact, questionText: '잠' }];
  if (
    mode === 'repeated unknown quantity' ||
    (!call && mode === 'unknown quantity correction')
  )
    return [
      {
        ...fact,
        questionText: '수면 중 999분 깨어난 기록은 진료에서 어떻게 설명할까요?',
      },
    ];
  if (!call && mode === 'rationale quantity correction')
    return [
      { ...fact, rationale: '수면 중 깨어난 시간이 999분으로 기록됐어요.' },
    ];
  if (call && mode === 'partial mixed')
    return [fact, clarification('careOptions')];
  if (call && mode !== 'repeated clarifications') return [fact];
  return [clarification('careOptions'), clarification('followUp')];
}

jest.mock('../../../providers/diagnostics', () => ({
  ...jest.requireActual('../../../providers/diagnostics'),
  providerDiagnostic: jest.fn(),
}));

test.each(modes)(
  'direct seeded Overview structures the actual first and correction requests: %s',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture('sleep');
    jest.mocked(providerDiagnostic).mockClear();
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
          const questions = questionsFor(mode, call);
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
      if (
        mode === 'unknown quantity correction' ||
        mode === 'rationale quantity correction' ||
        mode === 'repeated unknown quantity'
      ) {
        expect(providerDiagnostic).toHaveBeenCalledWith(
          'visit',
          'validation',
          'task_quantity_value',
        );
        expect(JSON.stringify(requests[1]?.messages)).toContain(
          'with no dates, measurements, counts, numeric values, or units in questionText or rationale',
        );
        expect(JSON.stringify(requests[1]?.messages)).not.toContain(
          'exact envelope citation union',
        );
      }
      for (const request of requests) {
        const schema = JSON.stringify(request.responseFormat?.schema);
        expect(schema).toContain('confirmed_fact');
        if (mode === 'partial mixed') {
          expect(schema).toContain('clarificationId');
          expect(schema).not.toContain(NO_SUPPORTED_OVERVIEW_VISIT_TOPIC);
        } else {
          expect(schema).not.toContain('clarificationId');
          expect(schema).toContain(NO_SUPPORTED_OVERVIEW_VISIT_TOPIC);
        }
        const wire = JSON.stringify(request.messages);
        expect(wire).toContain('at least one distinct confirmed_fact');
        expect(wire).toContain(
          'write questionText and rationale without numbers',
        );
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
        mode === 'repeated unknown quantity' ||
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
