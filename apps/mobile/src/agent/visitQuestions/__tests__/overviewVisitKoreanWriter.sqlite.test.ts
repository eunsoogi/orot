import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import { runVisitQuestionWorkflow } from '../workflow';

const question = '수면 중 깨어나는 기록 중 어떤 부분을 진료에서 이야기할까요?';
const rationale = '수면 중 깨어나는 기록을 진료에서 함께 살펴볼 수 있어요.';

const cases = [
  ['ordinary Hangul', question, rationale, 'routine', 'evidence-1', true],
  [
    'decomposed rationale',
    question,
    rationale.normalize('NFD'),
    'routine',
    'evidence-1',
    true,
  ],
  [
    'fullwidth question mark',
    question.replace(/\?$/u, '？'),
    rationale,
    'routine',
    'evidence-1',
    true,
  ],
  [
    'both forms',
    question.replace(/\?$/u, '？').normalize('NFD'),
    rationale.normalize('NFD'),
    'important',
    'evidence-1',
    true,
  ],
  [
    'no punctuation',
    question.slice(0, -1),
    rationale,
    'routine',
    'evidence-1',
    false,
  ],
  [
    'not terminal',
    question.replace(/\?$/u, '？ 이어서'),
    rationale,
    'routine',
    'evidence-1',
    false,
  ],
  ['explicit wrong priority', question, rationale, '보통', 'evidence-1', false],
  [
    'English rationale',
    question,
    'Ask about sleep in clinic.',
    'routine',
    'evidence-1',
    false,
  ],
  ['blank rationale', question, '   ', 'routine', 'evidence-1', false],
  [
    'one-letter rationale',
    question,
    ' 각 '.normalize('NFD'),
    'routine',
    'evidence-1',
    false,
  ],
  [
    'overlong rationale',
    question,
    '가'.repeat(401),
    'routine',
    'evidence-1',
    false,
  ],
  [
    'unsafe decomposed rationale',
    question,
    '지금 약을 중단하세요.'.normalize('NFD'),
    'routine',
    'evidence-1',
    false,
  ],
  [
    'unsupported amount survives NFC',
    question,
    '측정값은 999mg이에요.'.normalize('NFD'),
    'routine',
    'evidence-1',
    false,
  ],
  [
    'foreign reference',
    question,
    rationale,
    'routine',
    'unoffered-alias',
    false,
  ],
] as const;

test.each(cases)(
  'validates only canonically equivalent Korean on the owned Overview writer: %s',
  async (mode, questionText, reason, priority, evidenceId, ready) => {
    await withProtectedVisit(async fixture => {
      const transport = scriptedProvider(() =>
        complete({
          type: 'result',
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText,
                rationale: reason,
                priority,
                evidenceIds: [evidenceId],
              },
            ],
          },
          citations: [evidenceId],
        }),
      );
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: transport.selection,
        providerOptions: transport.options,
        generatedTools: passiveTools(),
        request: canonicalVisitRequest,
        directOverview: true,
      });
      if (!ready) {
        expect(result).toMatchObject({ status: 'rejected_output' });
        expect(result).not.toHaveProperty('questions');
        expect(transport.requests.length).toBeGreaterThanOrEqual(1);
        expect(transport.requests.length).toBeLessThanOrEqual(2);
        return;
      }
      if (result.status !== 'ready')
        throw new Error(mode + ': ' + result.status);
      expect(transport.requests).toHaveLength(1);
      expect(result.questions).toHaveLength(1);
      expect(result.questions[0]).toMatchObject({
        questionText: question,
        rationale,
        priority,
      });
      expect(result.questions[0]?.citations).toHaveLength(1);
      expect(result.questions[0]?.citations[0]?.locator).toMatchObject({
        kind: 'health_context_period',
        topic: 'sleep',
      });
    });
  },
);

test('the actual native writer instructions state the same rationale and priority contract on the first request', async () => {
  await withProtectedVisit(async fixture => {
    const transport = scriptedProvider(() =>
      complete({
        type: 'result',
        value: {
          status: 'needs_clarification',
          message: 'no_supported_overview_visit_topic',
        },
        citations: [],
      }),
    );
    await runVisitQuestionWorkflow({
      prepared: fixture.prepared,
      selection: transport.selection,
      providerOptions: transport.options,
      generatedTools: passiveTools(),
      request: canonicalVisitRequest,
      directOverview: true,
    });
    expect(transport.requests).toHaveLength(1);
    const request = serializeAppleRequest(transport.requests[0]!, 8192);
    expect(request.mode).toBe('structured');
    expect(JSON.stringify(request.nativeResponseSchema)).not.toContain(
      '"name":"citations"',
    );
    expect(JSON.stringify(request.nativeResponseSchema)).toContain(
      '"name":"evidenceIds"',
    );
    const text = request.instructions + '\n' + request.prompt;
    expect(text).toContain('Hangul rationale (2–400 trimmed characters)');
    expect(text).toContain('literal priority routine or important');
  });
});
