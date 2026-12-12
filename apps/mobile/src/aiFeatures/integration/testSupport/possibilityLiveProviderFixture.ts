import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';

export const possibilityTextResult = (text: string) =>
  providerSuccess({
    text,
    toolCalls: [],
    finishReason: 'complete' as const,
  });

/** Keep genuine reviewed-memory evidence in the final synthetic provider response. */
export function mockGroundedPossibilityGeneration(generate: jest.Mock) {
  generate
    .mockReset()
    .mockResolvedValueOnce(possibilityTextResult('요청하신 내용을 살펴볼게요.'))
    .mockResolvedValueOnce(possibilityTextResult('ALLOW'))
    .mockResolvedValueOnce(
      providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'local-read',
            name: 'local-reviewed-memory',
            arguments: { query: '합성 기억' },
          },
        ],
      }),
    )
    .mockImplementation(async (request: LanguageModelRequest) => {
      const evidence = request.messages.flatMap(message => {
        if (message.role !== 'user' || typeof message.content !== 'string')
          return [];
        try {
          const value = JSON.parse(message.content);
          return Array.isArray(value.evidence) ? value.evidence : [];
        } catch {
          return [];
        }
      });
      expect(evidence.length).toBeGreaterThan(0);
      return possibilityTextResult(
        JSON.stringify({
          type: 'result',
          value: {
            answerKind: 'grounded',
            answer: {
              ...answer,
              observations: '저장된 합성 기억을 확인했어요.',
            },
          },
          citations: evidence.map(item => item.evidenceId),
        }),
      );
    });
}
