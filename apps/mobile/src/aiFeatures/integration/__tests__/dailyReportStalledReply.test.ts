import type { MultiAgentRunResult } from '@orot/agent-runtime';
import { t } from '../../../i18n';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import {
  dailyGraphFailure,
  reportFailureOutcome,
} from '../dailyReportFailureDiagnostics';
import { dailyReportFailureMessage } from '../dailyReportFailurePresentation';

/** The model answered but stopped moving forward. The account and the network
 * are not the cause, so neither surface may name them. */
test('a daily reply that stopped moving forward names that cause', () => {
  const code = dailyGraphFailure({
    status: 'unavailable',
    reason: 'synthetic',
    providerErrorCode: 'response_stalled',
  } as MultiAgentRunResult<unknown>);
  expect(code).toBe('provider_answer_stalled');
  expect(reportFailureOutcome(code)).toBe('timeout');
  expect(dailyReportConversationFailure(code)).toEqual({
    status: 'failure',
    kind: 'provider_answer_stalled',
  });
  const message = t('ragConversation.failureAnswerStalled');
  expect(dailyReportFailureMessage(code, false)).toBe(message);
  expect(message).not.toBe(t('dailyReport.failure.provider'));
});
