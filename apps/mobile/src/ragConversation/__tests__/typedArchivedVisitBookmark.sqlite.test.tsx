import { installConversationExecution } from '../../../test-support/installConversationExecution';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState, DeviceEventEmitter } from 'react-native';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { ConversationMessage } from '../ConversationMessage';
import { ArchivedConversationVisitQuestions } from '../ArchivedConversationVisitQuestions';
import { composerSendWithReportBookmark } from '../composerReportBookmarkSend';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { currentConversationMessages } from '../currentConversationMessages';
import { tellReportBookmark } from '../tellReportBookmark';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';

import {
  artifactId,
  questionText,
  rationale,
  savedVisitQuestionFixture,
  holdVisitBookmarkFinalRead,
} from '../../memory/testSupport/savedVisitQuestionFixture';

jest.mock('../../memory/openSavedGeneratedReportReferences');
jest.mock('../tellReportBookmark');

const command = '이 진료 질문을 기억해 줘.';
const told = jest.mocked(tellReportBookmark);
test.each([
  'displayed',
  'marker-only',
  'loading',
  'unavailable',
  'locked',
  'changed',
  'missing',
  'closed',
  'unmounted',
  'hidden session',
  'new session version',
  'witness unavailable',
  'missed lock',
  'replaced during save',
  'late lock',
] as const)(
  'typed archived Visit bookmark admits only the visible exact original: %s',
  async mode => {
    const f = await savedVisitQuestionFixture({ includePersonalSource: true });
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    told.mockReset().mockResolvedValue();
    let unlocked = true;
    const generation = '00000000-0000-4000-8000-000000000001';
    const moved = '00000000-0000-4000-8000-000000000002';
    const witness = jest.fn(async (): Promise<string | null> =>
      unlocked ? generation : null,
    );
    if (mode === 'witness unavailable') witness.mockResolvedValue(null);
    if (mode === 'missed lock')
      witness.mockResolvedValue(moved).mockResolvedValueOnce(generation);
    const restoreNative = installConversationExecution(async () => unlocked, {
      encounterProtectedDataGeneration: witness,
    });
    let hold: ReturnType<typeof holdVisitBookmarkFinalRead> | undefined;
    let finishLoading: (() => void) | undefined;
    let store: ReturnType<typeof createConversationSessions> | undefined;
    let mounted: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const {
        value: archived,
        generated: question,
        pinIds,
        rawPinIds,
        readOriginal,
      } = f;
      const replaceOriginal = () =>
        f.replaceQuestionText('Synthetic replaced question?');
      const reader = {
        ...withUnownedBookmarkCatalogFixture(f.storage),
        isCurrentDatabase: () => true,
        async bookmarkArchivedVisitQuestions(
          input: Parameters<typeof f.storage.bookmarkArchivedVisitQuestions>[0],
        ) {
          if (mode === 'replaced during save') await replaceOriginal();
          return f.storage.bookmarkArchivedVisitQuestions(input);
        },
      };
      const open = jest.mocked(openSavedGeneratedReportReferences);
      open.mockClear().mockResolvedValue(reader);
      if (mode === 'loading')
        open.mockImplementationOnce(async () => {
          await new Promise<void>(resolve => {
            finishLoading = resolve;
          });
          return reader;
        });

      const recovery = jest.fn(async () => {
        throw new Error('No model or full restore');
      });
      const sessions = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => f.storage,
          createId: () => 'other',
          now: () => archived.createdAt,
        }),
        readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
          async () => f.storage,
        ),
        restoreSession: recovery,
        restoreSessionPage: recovery,
      });
      store = sessions;
      await sessions.attachExisting('selected', 0, archived.createdAt);
      const id = sessions.getSnapshot().activeId;
      const current = () =>
        sessions.getSnapshot().sessions.find(row => row.id === id)!;
      await waitFor(() =>
        expect(current().savedHistoryDisplay?.length).toBe(1),
      );
      const message = savedHistoryTranscript(
        current().savedHistoryDisplay!,
        currentConversationMessages(current()),
      ).at(-1)!;
      expect(message.savedHistoryDisplayOnly).toBe(true);
      expect(message.archivedVisitBookmark).toBeDefined();
      const visible = () => true;
      if (mode === 'unavailable') await replaceOriginal();
      if (mode !== 'marker-only') {
        mounted = await render(
          <ConversationMessage
            message={message}
            onOpenSource={jest.fn()}
            onLinkError={jest.fn()}
            renderVisitQuestions={value => (
              <ArchivedConversationVisitQuestions
                message={value}
                store={sessions}
                sessionId={id}
                visible={visible}
                theme={createNextVisitQuestionsTheme(false)}
              />
            )}
          />,
        );
        if (mode === 'loading') {
          await waitFor(() => expect(finishLoading).toBeDefined());
          expect(screen.queryByText(questionText)).toBeNull();
        } else if (mode === 'unavailable') {
          expect(await screen.findByRole('alert')).toBeVisible();
          expect(screen.queryByText(questionText)).toBeNull();
        } else {
          expect(await screen.findByText(questionText)).toBeVisible();
          expect(screen.getByText(rationale)).toBeVisible();
          expect(
            screen.queryByTestId(
              'conversation-preview-archived-visit-questions',
            ),
          ).toBeNull();
        }
      }
      expect(await pinIds()).toEqual([]);
      if (mode === 'locked') {
        unlocked = false;
        await act(() =>
          DeviceEventEmitter.emit('ConversationExecutionChanged', {
            kind: 'protectedData',
            available: false,
          }),
        );
        expect(screen.getByText(questionText)).toBeVisible();
      } else if (mode === 'changed') await replaceOriginal();
      else if (
        mode === 'missing' ||
        mode === 'closed' ||
        mode === 'hidden session' ||
        mode === 'new session version'
      )
        await f.retireArchived(mode);
      else if (mode === 'unmounted') {
        await mounted!.unmount();
        mounted = undefined;
      }
      const send = jest.fn();
      const readsBefore = open.mock.calls.length;
      sessions.setDraft(id, command);
      if (mode === 'late lock') hold = holdVisitBookmarkFinalRead(f);
      await act(async () => {
        composerSendWithReportBookmark(
          sessions,
          id,
          visible,
          send,
          undefined,
        )();
      });
      if (hold) {
        await waitFor(() => expect(hold?.held()).toBe(true), { timeout: 5000 });
        // Availability stays true: only the native loss can retire this save.
        await act(() => {
          DeviceEventEmitter.emit('ConversationExecutionChanged', {
            kind: 'protectedData',
            available: false,
          });
          hold?.release();
        });
      }
      // Only a report on screen has a bubble that can tell the result.
      await waitFor(() =>
        expect(alert.mock.calls.length + told.mock.calls.length).toBe(1),
      );
      for (const call of [send, recovery]) expect(call).not.toHaveBeenCalled();
      if (['displayed', 'witness unavailable', 'missed lock'].includes(mode))
        expect(witness).toHaveBeenCalled();
      if (mode === 'displayed') {
        expect(told).toHaveBeenCalledWith(
          'visit_questions',
          { artifactId, sessionId: 'selected' },
          true,
        );
        expect(await pinIds()).toEqual([artifactId]);
        expect(await rawPinIds()).toEqual([artifactId]);
        expect(await readOriginal()).toEqual([
          { id: question.identity.id, questionText, rationale },
        ]);
        expect(current().draft).toBe('');
      } else {
        for (const [, , kept] of told.mock.calls) expect(kept).toBe(false);
        expect(await pinIds()).toEqual([]);
        expect(await rawPinIds()).toEqual([]);
        expect(current().draft).toBe(command);
        if (
          ['marker-only', 'loading', 'unavailable', 'unmounted'].includes(mode)
        )
          expect(open.mock.calls).toHaveLength(readsBefore);
      }
    } finally {
      hold?.close();
      await mounted?.unmount();
      finishLoading?.();
      store?.dispose();
      AppState.currentState = prior;
      restoreNative();
      jest.restoreAllMocks();
      f.close();
    }
  },
);
