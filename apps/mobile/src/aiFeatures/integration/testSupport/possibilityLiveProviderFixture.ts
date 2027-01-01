import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import type { SqlDatabase } from '@orot/storage';
import { hasPossibilityCreationSeal } from '../../../conversationTools/possibilityOriginalReceipt';
import { publicSearchNotice } from '../defaultPublicSearch';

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

/** The reviewed memory and note saved from conversation remain the exact cited sources. */
export function assertGroundedPossibilityReply(
  result: RagConversationOutcome,
  question: string,
  records: readonly unknown[],
  unknownSearch: boolean,
) {
  expect(result).toMatchObject({
    status: 'answer',
    citations: records.map(() =>
      expect.objectContaining({ sourceKind: 'reviewed_memory' }),
    ),
  });
  if (unknownSearch) {
    if (result.status !== 'answer') throw new Error(result.status);
    expect(hasPossibilityCreationSeal(result, question)).toBe(true);
    expect(result.answer.split(publicSearchNotice('unavailable'))).toHaveLength(
      2,
    );
  }
}

export function assertClarificationWithoutPossibilityReport(
  result: RagConversationOutcome,
  question: string,
  stored: unknown,
) {
  expect(result).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining('어떤 증상이 있었는지 알려주시겠어요?'),
    citations: [],
    healthSources: [],
  });
  if (result.status !== 'answer') throw new Error(result.status);
  expect(hasPossibilityCreationSeal(result, question)).toBe(false);
  expect(stored).toBeNull();
}

export async function assertClosedUnknownSearch(database: SqlDatabase) {
  expect(
    (
      await database.execute(
        "SELECT status, result FROM conversation_operation_journal WHERE operation_id LIKE '%:search'",
      )
    ).rows,
  ).toEqual([{ status: 'closed_unknown', result: null }]);
}
