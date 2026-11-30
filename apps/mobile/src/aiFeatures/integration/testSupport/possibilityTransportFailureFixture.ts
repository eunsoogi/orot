import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';

/** The same failed report must not produce account advice for both boundaries. */
export function assertPossibilityTransportFailure(
  result: RagConversationOutcome,
  transport: boolean,
  report: jest.Mock,
) {
  expect(result).toEqual({
    status: 'failure',
    kind: transport ? 'provider_unavailable' : 'provider_response_malformed',
  });
  expect(report).toHaveBeenCalledWith(
    'rag',
    'provider_error',
    transport ? 'provider_unavailable' : 'malformed_response',
  );
  if (result.status !== 'failure') throw new Error('Expected failed report');
  expect(getRagConversationFailureCopy(result.kind)).toContain(
    transport ? '연결 상태' : '답변 형식을 해석하지 못했어요',
  );
}
