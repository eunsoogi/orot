import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { VisitQuestionRecord } from '@orot/domain';
import { ManualVisitTargetPanels } from '../../ragConversation/ManualVisitTargetPanels';
import { openManualVisitRecords } from '../../ragConversation/manualVisitRecordService';
import { OverviewPreparedVisits } from '../OverviewPreparedVisits';

const mockSession = { id: 0, messages: [], restoring: false };
const mockStore = { toolSourceSessionId: () => null };

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  useConversationSessions: () => mockStore,
}));
jest.mock('../../ragConversation/useConversationPresentationSnapshot', () => ({
  useConversationPresentationSnapshot: () => ({
    activeId: 0,
    sessions: [mockSession],
  }),
}));
jest.mock('../../ragConversation/ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));
jest.mock('../../ragConversation/manualVisitRecordService', () => ({
  openManualVisitRecords: jest.fn(),
}));

test.each(['overview', 'conversation'] as const)(
  '%s retries the exact visit and shows the retained answer without reopening its source',
  async host => {
    const originalState = AppState.currentState;
    AppState.currentState = 'active';
    const target = 'synthetic-target';
    const answer = 'Synthetic independently authored answer';
    const deletedQuestion = 'Synthetic removed question';
    const loadDeletedSourceAnswers = jest.fn(async (id: string) => [
      {
        id,
        sourceDeleted: true,
        answer,
        questionText: deletedQuestion,
      } as VisitQuestionRecord,
    ]);
    loadDeletedSourceAnswers.mockRejectedValueOnce(
      new Error('synthetic read failure'),
    );
    const load = jest.fn().mockResolvedValue([]);
    jest.mocked(openManualVisitRecords).mockResolvedValue({
      load,
      loadDeletedSourceAnswers,
      saveManual: jest.fn(),
      edit: jest.fn(),
    });
    try {
      const view = await render(
        host === 'overview' ? (
          <OverviewPreparedVisits appointmentId={target} />
        ) : (
          <ManualVisitTargetPanels
            content="recaps"
            store={mockStore as never}
            session={mockSession as never}
            sessionId={0}
            messages={[
              {
                visitQuestions: {
                  appointment: { id: target },
                  review: { expectedSavedQuestions: [] },
                },
              } as never,
            ]}
            compact={false}
            disclaimer=""
          />
        ),
      );
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        host === 'overview'
          ? '진료 질문을 불러오지 못했어요.'
          : '출처가 삭제된 답변을 불러오지 못했어요.',
      );
      expect(screen.queryByText('출처 삭제됨')).toBeNull();
      await fireEvent.press(
        screen.getByRole('button', { name: '다시 불러오기' }),
      );
      expect(await screen.findByText(answer)).toBeVisible();
      expect(screen.getByText('출처 삭제됨')).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByText(deletedQuestion)).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(loadDeletedSourceAnswers.mock.calls).toEqual([[target], [target]]);
      expect(load).toHaveBeenCalledTimes(host === 'overview' ? 2 : 0);
      await view.unmount();
    } finally {
      AppState.currentState = originalState;
    }
  },
);
