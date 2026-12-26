import '../../../test-support/mocks/conversationExecution';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { ArchivedConversationVisitQuestions } from '../ArchivedConversationVisitQuestions';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { t } from '../../i18n';

jest.mock('../../memory/openSavedGeneratedReportReferences');
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { ConversationMessage } from '../ConversationMessage';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';

test.each([
  'valid',
  'corrected',
  'locked',
  'replaced',
  'return',
  'new database',
  'replacement before paint',
  'transient read failure',
] as const)(
  'the exact original Visit appears inline and survives lock: %s',
  async mode => {
    const f = await setup();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const move = installReportAppState();
    let databaseCurrent = true;
    try {
      await f.repository.put('appointment', appointment);
      const original = (await f.repository.get('appointment', appointment.id))!;
      const revision = fingerprint(original);
      const source = {
        ...f.personal.reference,
        sourceId: appointment.id,
        evidenceId: appointment.id,
        sourceRevision: revision,
        evidenceRevision: revision,
      };
      const archived = await f.save('archived-visit', {
        sources: [
          f.personal,
          {
            reference: source,
            records: [{ kind: 'appointment', id: appointment.id, revision }],
          },
        ],
        visitQuestions: {
          appointmentId: appointment.id,
          source,
          candidates: [
            {
              identity: { id: 'synthetic-question' },
              questionText: 'Synthetic selected question',
              rationale: 'Synthetic retained reason',
              priority: 'important',
              citations: [],
            },
          ],
        },
      });
      if (mode === 'corrected') {
        await f.repository.put('health_observation', {
          ...f.inside,
          value: { kind: 'quantity', amount: 92, unit: 'bpm' },
        });
        await f.repository.put('appointment', {
          ...original,
          calendarEventSnapshot: {
            ...original.calendarEventSnapshot!,
            title: 'Corrected synthetic visit title',
          },
        });
      }
      const page = await conversationSavedHistoryDisplayOption(
        async () => f.storage,
      )('selected', 0, new AbortController().signal);
      const message = savedHistoryTranscript(
        page.rows.map((row, i) => ({
          row,
          questionId: i * 2 + 1,
          answerId: i * 2 + 2,
        })),
        [],
      ).find(row => row.role === 'assistant')!;
      expect(message.archivedVisitBookmark).toBeDefined();
      expect(JSON.stringify(page.rows)).not.toContain(
        'Synthetic selected question',
      );
      if (mode === 'replaced')
        await f.db.execute(
          'UPDATE conversation_artifacts SET result_json = ? WHERE id = ?',
          [
            JSON.stringify({ ...archived, answer: 'Synthetic replacement' }),
            archived.id,
          ],
        );
      const listeners = new Set<(event: ConversationExecutionEvent) => void>();
      jest.mocked(conversationExecutionNative).mockReturnValue({
        bridgeAvailable: true,
        currentPhase: () =>
          AppState.currentState === 'active' ? 'active' : 'inactive',
        protectedDataAvailable: async () => mode !== 'locked',
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        begin: async () => true,
        end: () => {},
        isActive: async () => true,
      });
      const open = jest.mocked(openSavedGeneratedReportReferences);
      open.mockClear().mockResolvedValue({
        ...withUnownedBookmarkCatalogFixture(f.storage),
        isCurrentDatabase: () => databaseCurrent,
        abandonArchivedVisitBookmarkPreview: preview => {
          f.storage.abandonArchivedVisitBookmarkPreview(preview);
          if (mode === 'replacement before paint') databaseCurrent = false;
        },
      });
      if (mode === 'transient read failure')
        open.mockRejectedValueOnce(
          new Error('Transient protected open failure'),
        );
      const recover = jest.fn(async () => {
        throw new Error('No regen or full restore');
      });
      const store = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => f.storage,
          createId: () => 'other',
          now: () => archived.createdAt,
        }),
        readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
          async () => f.storage,
        ),
        restoreSession: recover,
        restoreSessionPage: recover,
      });
      await store.attachExisting('selected', 0, archived.createdAt);
      const sessionId = store.getSnapshot().activeId;
      const visible = () => true;
      const mounted = await render(
        <ConversationMessage
          message={message}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
          renderVisitQuestions={value => (
            <ArchivedConversationVisitQuestions
              message={value}
              store={store}
              sessionId={sessionId}
              visible={visible}
              theme={createNextVisitQuestionsTheme(false)}
            />
          )}
        />,
      );
      if (mode === 'transient read failure') {
        expect(await screen.findByRole('alert')).toBeVisible();
        await move('inactive');
        await move('active');
        expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
        expect(open).toHaveBeenCalledTimes(2);
      } else if (mode === 'replacement before paint') {
        await waitFor(() => expect(databaseCurrent).toBe(false));
        expect(screen.queryByText('Synthetic selected question')).toBeNull();
        expect(open).toHaveBeenCalledTimes(1);
      } else if (mode !== 'replaced') {
        expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
        expect(screen.queryByText(t('visitQuestions.inline.title'))).toBeNull();
        expect(screen.getByTestId('next-visit-question-0')).toBeTruthy();
        expect(screen.getByText('Synthetic selected question')).toBeVisible();
        expect(screen.getByText('Synthetic retained reason')).toBeVisible();
        expect(screen.getByTestId('question-number-0')).toHaveTextContent('1');
        expect(
          screen.getByTestId('visit-rationale-preview-0'),
        ).toHaveTextContent('Synthetic retained reason');
        expect(screen.queryByTestId('visit-review-controls-0')).toBeNull();
        if (mode === 'return' || mode === 'new database') {
          const question = screen.getByText('Synthetic selected question');
          await move('background');
          await act(() => {
            listeners.forEach(notify => notify({ kind: 'phase' }));
          });
          databaseCurrent = mode === 'return';
          await move('active');
          if (databaseCurrent) {
            expect(screen.getByText('Synthetic selected question')).toBe(
              question,
            );
            expect(open).toHaveBeenCalledTimes(1);
          } else
            expect(
              screen.queryByText('Synthetic selected question'),
            ).toBeNull();
        }
        // A lock notification keeps the displayed questions (no reread).
        const reads = open.mock.calls.length;
        await act(() => {
          for (const notify of [...listeners])
            notify({ kind: 'protectedData', available: false });
        });
        if (mode !== 'new database') {
          expect(screen.getByText('Synthetic selected question')).toBeVisible();
          expect(open).toHaveBeenCalledTimes(reads);
        }
      } else {
        expect(screen.queryByText('Synthetic selected question')).toBeNull();
        const unavailable = screen.getByRole('alert');
        expect(unavailable).toHaveTextContent(
          t('ragConversation.conversation.savedVisitQuestionsUnavailable'),
        );
        expect(screen.queryByTestId('archived-visit-read-only')).toBeNull();
        expect(open).toHaveBeenCalledTimes(1);
        await move('inactive');
        await move('active');
        expect(open).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toBe(unavailable);
      }
      expect(screen.queryByTestId('inline-visit-save')).toBeNull();
      expect(
        screen.queryByTestId('conversation-preview-archived-visit-questions'),
      ).toBeNull();
      expect(await f.storage.listSavedVisitQuestionReferences()).toHaveLength(
        0,
      );
      expect(recover).not.toHaveBeenCalled();
      await mounted.unmount();
      expect(listeners.size).toBe(0);
    } finally {
      AppState.currentState = phase;
      jest.restoreAllMocks();
      f.close();
    }
  },
);
