import { Alert, StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationAnswerTimestamp } from '../ConversationAnswerTimestamp';
import { ConversationVoiceEndMarker } from '../ConversationVoiceEndMarker';
import { ConversationTimelineMark } from '../ConversationTimelineMark';
import { ConversationDeletionContext } from '../ConversationDeletionContext';
import { ConversationSessionDeletionPreviewModal } from '../ConversationSessionDeletionPreviewModal';
import {
  confirmSingleAnswerDeletion,
  confirmVoiceCallDeletion,
} from '../conversationDeletionActions';
import { SavedResearchBrowser } from '../../generatedReports/SavedResearchBrowser';
import { conversationDeletionCopy as copy } from '../../i18n/conversationDeletionKo';

describe('conversation and research deletion controls', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders 답변 삭제 and 이 대화 전체 삭제 beside answer timestamp with exact accessible labels', async () => {
    const onDeleteAnswer = jest.fn();
    const onRequestDeleteSession = jest.fn();
    const target = {
      id: 'ans-1',
      sessionId: 'sess-1',
      createdAt: '2026-10-05T00:00:00.000Z',
    };
    await render(
      <ConversationDeletionContext.Provider
        value={{ onDeleteAnswer, onRequestDeleteSession }}
      >
        <ConversationAnswerTimestamp
          timestamp={target.createdAt}
          deleteTarget={target}
        />
      </ConversationDeletionContext.Provider>,
    );
    await fireEvent.press(screen.getByLabelText(copy.answerAction));
    expect(onDeleteAnswer).toHaveBeenCalledWith(target);
    await fireEvent.press(screen.getByLabelText(copy.sessionAction));
    expect(onRequestDeleteSession).toHaveBeenCalledWith('sess-1');
  });

  it('renders 통화 삭제 on captionless ended-call card and 이 대화 전체 삭제 on session start', async () => {
    const onDeleteCall = jest.fn();
    const onRequestDeleteSession = jest.fn();
    const callTarget = {
      id: 'voice-end:call-1',
      sessionId: 'sess-1',
      createdAt: '2026-10-05T00:00:00.000Z',
    };
    await render(
      <ConversationDeletionContext.Provider
        value={{ onDeleteCall, onRequestDeleteSession }}
      >
        <ConversationTimelineMark
          mark={{ kind: 'session-start', words: true }}
          sessionId="sess-1"
        />
        <ConversationVoiceEndMarker
          task={{ kind: 'voice_end', durationSeconds: 45 }}
          deleteTarget={callTarget}
        />
      </ConversationDeletionContext.Provider>,
    );
    await fireEvent.press(screen.getByLabelText(copy.callAction));
    expect(onDeleteCall).toHaveBeenCalledWith(callTarget);
    await fireEvent.press(
      screen.getByTestId('conversation-session-start-delete-sess-1'),
    );
    expect(onRequestDeleteSession).toHaveBeenCalledWith('sess-1');
  });

  it('shows plain vs turn-whole confirmation copy and leaves data intact on cancel', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const commit = jest.fn(async () => 'deleted' as const);
    const onDeleted = jest.fn();

    await confirmSingleAnswerDeletion(
      async () => ({
        status: 'ready',
        branch: 'plain_preserve_question',
        sessionId: 's1',
        sessionVersion: 0,
        generation: 0,
        commit,
      }),
      onDeleted,
    );
    expect(alertSpy).toHaveBeenCalledWith(
      copy.answerAction,
      copy.answerPlainBody,
      expect.any(Array),
      expect.any(Object),
    );
    const buttons = alertSpy.mock.calls[0]?.[2];
    buttons?.[0]?.onPress?.();
    expect(commit).not.toHaveBeenCalled();

    alertSpy.mockClear();
    await confirmSingleAnswerDeletion(
      async () => ({
        status: 'ready',
        branch: 'direct_photo_turn',
        sessionId: 's1',
        sessionVersion: 0,
        generation: 0,
        commit,
      }),
      onDeleted,
    );
    expect(alertSpy).toHaveBeenCalledWith(
      copy.answerAction,
      copy.answerTurnWholeBody,
      expect.any(Array),
      expect.any(Object),
    );

    alertSpy.mockClear();
    await confirmVoiceCallDeletion(
      async () => ({ status: 'active_work' }),
      onDeleted,
    );
    expect(alertSpy).toHaveBeenCalledWith(copy.activeWorkBlocked);
  });

  it('renders mandatory single-session preview with time range and unavailable items without content', async () => {
    const onClose = jest.fn();
    const onConfirmDelete = jest.fn();
    await render(
      <ConversationSessionDeletionPreviewModal
        preview={{
          sessionId: 's1',
          version: 0,
          generation: 0,
          startedAt: '2026-10-05T01:00:00.000Z',
          endedAt: '2026-10-05T02:00:00.000Z',
          items: [
            {
              kind: 'unavailable',
              id: 'hidden-1',
              createdAt: '2026-10-05T01:30:00.000Z',
              unavailable: true,
            },
          ],
          scopeRevision: 'rev-1',
        }}
        onClose={onClose}
        onConfirmDelete={onConfirmDelete}
      />,
    );
    expect(screen.getByText(copy.sessionPreviewTitle)).toBeTruthy();
    expect(screen.getByText(copy.unavailableMaterial)).toBeTruthy();
    const surface = screen.getByTestId('conversation-session-delete-preview');
    expect(surface.props.accessibilityViewIsModal).toBe(true);
    expect(StyleSheet.flatten(surface.props.style).padding).toBe(16);
    await fireEvent(surface, 'experimental_onSafeAreaInsetsChange', {
      nativeEvent: { insets: { top: 12, right: 8, bottom: 5, left: 3 } },
    });
    expect(
      StyleSheet.flatten(
        screen.getByTestId('conversation-session-delete-preview').props.style,
      ),
    ).toMatchObject({
      paddingTop: 28,
      paddingRight: 24,
      paddingBottom: 21,
      paddingLeft: 19,
    });
    await fireEvent.press(
      screen.getByTestId('conversation-session-delete-close'),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(
      screen.getByTestId('conversation-session-delete-confirm'),
    );
    expect(onConfirmDelete).toHaveBeenCalledTimes(1);
  });

  it('renders SavedResearchBrowser empty state and list row delete confirmation', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const emptyPort = {
      list: jest.fn(async () => []),
      readDetail: jest.fn(async () => null),
      prepareDelete: jest.fn(async () => ({ status: 'unavailable' as const })),
    };
    const { unmount } = await render(<SavedResearchBrowser port={emptyPort} />);
    await waitFor(() =>
      expect(screen.getByText(copy.researchEmpty)).toBeTruthy(),
    );
    await unmount();

    const commit = jest.fn(async () => 'deleted' as const);
    const populatedPort = {
      list: jest.fn(async () => [
        {
          id: 7,
          revision: 'rev-7',
          createdAt: '2026-10-05T01:00:00.000Z',
          title: '합성 조사 항목',
          originSession: null,
          unavailable: false,
        },
      ]),
      readDetail: jest.fn(async () => null),
      prepareDelete: jest.fn(async () => ({
        status: 'ready' as const,
        id: 7,
        commit,
      })),
    };
    await render(<SavedResearchBrowser port={populatedPort} />);
    await waitFor(() =>
      expect(screen.getByText('합성 조사 항목')).toBeTruthy(),
    );
    await fireEvent.press(screen.getByTestId('saved-research-delete-7'));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        copy.researchAction,
        copy.researchBody,
        expect.any(Array),
        expect.any(Object),
      ),
    );
  });
});
