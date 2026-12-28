import { AccessibilityInfo, Alert, Pressable } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { SavedResearchBrowser } from '../../generatedReports/SavedResearchBrowser';
import { ConversationDeletionHost } from '../ConversationDeletionHost';
import { useConversationDeletionHandlers } from '../ConversationDeletionContext';
import * as ConversationSessionsCtx from '../ConversationSessionsContext';
import { answerDeletionTargetForMessage } from '../answerDeletionTarget';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { readConversationSessionDeletionPreview } from '../../storage/conversationSessionDeletionPreview';
import type { ConversationSessions } from '../conversationSessions';

const makeDetail = (id = 9, revision = 'rev-1') => ({
  row: {
    id,
    revision,
    createdAt: '2026-10-05T00:00:00.000Z',
    title: '합성 조사 상세',
    originSession: null,
    unavailable: false,
  },
  artifact: {
    id,
    createdAt: '2026-10-05T00:00:00.000Z',
    originFeature: 'conversation',
    originSession: null,
    providerId: 'openai',
    modelId: 'gpt-5',
    source: {
      kind: 'public_web_search' as const,
      sources: [{ title: '합성 출처', url: 'https://example.invalid' }],
      status: 'historical_snapshot' as const,
    },
    generatedText: '합성 본문',
    inputSources: [],
  },
});

function HostTrigger({ sessionId }: { readonly sessionId: string }) {
  const { onRequestDeleteSession } = useConversationDeletionHandlers() ?? {};
  return (
    <Pressable
      testID="trigger-session-delete"
      onPress={() => onRequestDeleteSession?.(sessionId)}
    />
  );
}

describe('deletion focus restoration and safety guards', () => {
  afterEach(() => jest.restoreAllMocks());

  it('restores accessibility focus after SavedResearchBrowser remounts on close, delete, and changed disappearance', async () => {
    jest
      .spyOn(require('react-native'), 'findNodeHandle')
      .mockImplementation(node => (node ? 42 : null));
    const focusSpy = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation(() => {});
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    let outcome: 'deleted' | 'changed' = 'deleted';
    let detailAvailable = true;
    const port = {
      list: jest.fn(async () => [makeDetail().row]),
      readDetail: jest.fn(async () => (detailAvailable ? makeDetail() : null)),
      prepareDelete: jest.fn(async () => ({
        status: 'ready' as const,
        id: 9,
        commit: async () => outcome,
      })),
    };

    const { unmount } = await render(<SavedResearchBrowser port={port} />);
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-open-9')).toBeTruthy(),
    );

    // 1) Close detail -> remounts list heading -> sets focus
    await fireEvent.press(screen.getByTestId('saved-research-open-9'));
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-back')).toBeTruthy(),
    );
    await fireEvent.press(screen.getByTestId('saved-research-back'));
    await waitFor(() => expect(focusSpy).toHaveBeenCalledWith(42));
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // 2) Delete from detail -> 'deleted' -> remounts list heading -> sets focus
    focusSpy.mockClear();
    alertSpy.mockClear();
    await fireEvent.press(screen.getByTestId('saved-research-open-9'));
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-detail-delete-9')).toBeTruthy(),
    );
    await fireEvent.press(screen.getByTestId('saved-research-detail-delete-9'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    alertSpy.mock.calls[0]?.[2]?.[1]?.onPress?.();
    await waitFor(() => expect(focusSpy).toHaveBeenCalledWith(42));
    await unmount();

    // 3) Delete from detail -> 'changed' + gone -> remounts list heading -> sets focus
    focusSpy.mockClear();
    alertSpy.mockClear();
    outcome = 'changed';
    await render(<SavedResearchBrowser port={port} />);
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-open-9')).toBeTruthy(),
    );
    await fireEvent.press(screen.getByTestId('saved-research-open-9'));
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-detail-delete-9')).toBeTruthy(),
    );
    detailAvailable = false;
    await fireEvent.press(screen.getByTestId('saved-research-detail-delete-9'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    alertSpy.mock.calls[0]?.[2]?.[1]?.onPress?.();
    await waitFor(() => expect(focusSpy).toHaveBeenCalledWith(42));
  });

  it('restores focus after modal close and does not block unrelated earlier sessions when an unlisted draft session is busy', async () => {
    jest
      .spyOn(require('react-native'), 'findNodeHandle')
      .mockImplementation(node => (node ? 77 : null));
    const focusSpy = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation(() => {});

    await withReopenableDatabase(async conn => {
      const db = conn.database;
      const storage = createConversationArtifactStorage(db);
      const gen = await storage.currentGeneration();
      await storage.createSession('s-earlier', gen);

      const mockStore = {
        getSnapshot: () => ({
          activeId: 1,
          deleted: null,
          sessions: [
            {
              id: 1,
              title: '',
              createdAt: '2026-10-05T00:00:00.000Z',
              draft: '',
              messages: [],
              pendingMessage: null,
              busy: true,
              error: '',
            },
          ],
        }),
        toolSourceSessionId: () => null,
        refreshAfterSourceDeletion: jest.fn(),
      } as unknown as ConversationSessions;
      jest
        .spyOn(ConversationSessionsCtx, 'useOptionalConversationSessions')
        .mockReturnValue(mockStore);

      const { unmount } = await render(
        <ConversationDeletionHost openDb={async () => db}>
          <HostTrigger sessionId="s-earlier" />
        </ConversationDeletionHost>,
      );
      await fireEvent.press(screen.getByTestId('trigger-session-delete'));
      await waitFor(() =>
        expect(
          screen.getByTestId('conversation-session-delete-close'),
        ).toBeTruthy(),
      );
      await fireEvent.press(
        screen.getByTestId('conversation-session-delete-close'),
      );
      await waitFor(() => expect(focusSpy).toHaveBeenCalledWith(77));
      await unmount();
    });
  });

  it('excludes unsaved live replies with only toolMessageId and restored partial rows without interruptionReason', () => {
    const unsavedLive = {
      id: 1,
      role: 'assistant' as const,
      content: '미저장 실시간 답변',
      toolMessageId: 'turn-unsaved',
      answerCreatedAt: '2026-10-05T00:00:00.000Z',
    };
    expect(answerDeletionTargetForMessage(unsavedLive, 's1')).toBeUndefined();
    expect(
      answerDeletionTargetForMessage(
        { ...unsavedLive, retainedTurnId: 'turn-saved' },
        's1',
      ),
    ).toEqual({
      id: 'turn-saved',
      sessionId: 's1',
      answerCreatedAt: '2026-10-05T00:00:00.000Z',
    });

    const restoredPartial = savedHistoryTranscript(
      [
        {
          questionId: 10,
          answerId: 11,
          row: {
            kind: 'answer',
            id: 'turn-partial',
            createdAt: '2026-10-05T00:00:00.000Z',
            question: '질문',
            answer: '부분 답변',
            partial: true,
          },
        },
      ],
      [],
    ).find(m => m.role === 'assistant');
    expect(restoredPartial?.incomplete).toBe(true);
    expect(
      answerDeletionTargetForMessage(restoredPartial!, 's1'),
    ).toBeUndefined();
  });

  it('classifies non-object artifact JSON values as unavailable in session deletion preview', async () => {
    await withReopenableDatabase(async conn => {
      const db = conn.database;
      const storage = createConversationArtifactStorage(db);
      const gen = await storage.currentGeneration();
      await storage.createSession('s-json', gen);
      const payloads = ['null', '[]', '123', '"str"', 'true'];
      for (let i = 0; i < payloads.length; i += 1) {
        await db.execute(
          `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, 's-json', ?, ?)`,
          [`art-${i}`, `2026-10-05T00:0${i}:00.000Z`, payloads[i]],
        );
      }
      const preview = await readConversationSessionDeletionPreview(
        db,
        async () => {},
        's-json',
      );
      expect(preview?.items.map(i => [i.kind, i.unavailable])).toEqual(
        payloads.map(() => ['unavailable', true]),
      );
    });
  });
});
