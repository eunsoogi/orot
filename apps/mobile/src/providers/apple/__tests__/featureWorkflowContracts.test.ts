import { batch, run } from '../testSupport/rankedWorkflowFixtures';
import { createVisitQuestionTaskResponder } from '../../../agent/visitQuestions/taskContract';

const evidence = {
  ...batch,
  items: [
    {
      ...batch.items[0],
      content:
        '합성 기록: 최근 일주일 동안 새벽에 깨고 다시 잠들기 어렵다고 기록했어요.',
    },
  ],
};

describe.each(['Apple', 'ChatGPT'] as const)(
  '%s feature task contracts',
  kind => {
    it('validates three source-linked questions using the real visit task', async () => {
      const { result } = await run(kind, evidence, {
        task: createVisitQuestionTaskResponder(),
        output: {
          type: 'result',
          citations: ['e1'],
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText: '새벽에 깨는 변화는 어떻게 살펴보면 좋을까요?',
                rationale: '기록한 수면 변화를 함께 확인해요.',
                priority: 'important',
                evidenceIds: ['e1'],
              },
              {
                kind: 'confirmed_fact',
                questionText: '다음 방문까지 어떤 수면 기록을 준비할까요?',
                rationale: '변화의 경과를 확인할 기록이 필요해요.',
                priority: 'routine',
                evidenceIds: ['e1'],
              },
              {
                kind: 'confirmed_fact',
                questionText: '다시 잠들기 어려운 때 확인할 점이 있을까요?',
                rationale: '기록된 불편에 관해 질문해요.',
                priority: 'routine',
                evidenceIds: ['e1'],
              },
            ],
          },
        },
      });
      expect(result.status).toBe('result');
      if (result.status !== 'result') throw new Error(JSON.stringify(result));
      expect(result.value).toMatchObject({
        status: 'suggestions',
        questions: [
          expect.objectContaining({
            citations: [expect.objectContaining({ evidenceId: 'e1' })],
          }),
          expect.anything(),
          expect.anything(),
        ],
      });
    });
  },
);
