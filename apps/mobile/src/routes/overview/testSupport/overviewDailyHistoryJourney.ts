import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import * as sessionOptions from '../../../aiFeatures/integration/conversationSessionOptions';

const title = 'Synthetic History citation';
const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-history-source',
  sourceRevision: 'synthetic-revision',
  evidenceId: 'synthetic-history-evidence',
  evidenceRevision: 'synthetic-revision',
  reviewState: 'unknown',
  effectiveTime: '2035-01-01',
  locator: { title },
};

/** Seed an existing retained transcript, without bypassing History's source admission. */
export function installDailyHistorySource(
  options: ReturnType<typeof sessionOptions.createConversationSessionOptions>,
) {
  return jest
    .spyOn(sessionOptions, 'createConversationSessionOptions')
    .mockReturnValue({
      ...options,
      restoreSessionPage: async () => ({
        turns: [
          {
            question: 'Synthetic earlier question',
            answer: title,
            toolMessageId: 'synthetic-earlier-turn',
            citations: [reference],
          },
        ],
        taskCards: [],
        nextCursor: null,
      }),
    });
}

export async function exerciseDailyHistorySource(
  goBack: () => Promise<void>,
  whileCovered?: () => Promise<void>,
) {
  await fireEvent.press(screen.getByTestId('conversation-composer-history'));
  const historyID = 'conversation-read-only-transcript';
  const history = await screen.findByTestId(historyID);
  await waitFor(() => expect(within(history).getByText(title)).toBeVisible());
  await fireEvent.press(
    within(history).getByRole('button', { name: /건강 기록/u }),
  );
  expect(await screen.findByTestId('ai-feature-source-detail')).toBeVisible();
  await whileCovered?.();
  await goBack();
  expect(await screen.findByTestId(historyID)).toBe(history);
  await goBack();
  expect(screen.queryByTestId('overview-analysis-back')).toBeNull();
  expect(screen.getByTestId('assistant-profile-label')).toBeVisible();
  expect(screen.getByTestId('rag-conversation-composer')).toBeVisible();
}
