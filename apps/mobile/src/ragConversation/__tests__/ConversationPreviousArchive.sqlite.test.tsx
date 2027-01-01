import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationSessionOptions } from '../../aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  seedPreviousConversationArchive,
  plan,
  selectionOf,
  final,
  oldQuestion,
} from '../testSupport/seedPreviousConversationArchive';
import { expectPreviousArchive } from '../testSupport/expectPreviousArchive';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import type { ConversationScreenProps } from '../ConversationScreenProps';

const first = 'Synthetic already reviewed first reply';
const route = Object.assign(() => true, {
  route: { isCurrent: () => true, subscribe: () => () => {} },
});

test.each([
  'owned delete',
  'delete',
  'clear',
  'guarded delete',
  'revoke and recover',
  'absent opening',
  'source deletion with Apple Intelligence selected',
  'source deletion with ChatGPT Plan selected',
] as const)(
  'only displays the prior owner through a cold model rollover; lock keeps it, real changes retire it: %s',
  async action => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-prior-mounted-'));
    const path = join(dir, 'synthetic.sqlite');
    let connection = openSqliteTestDatabase(path);
    let view: Awaited<ReturnType<typeof render>> | undefined;
    const appState = AppState.currentState;
    AppState.currentState = 'active';
    const listeners = new Set<(event: ConversationExecutionEvent) => void>();
    let unlocked = true;
    const protect = (available: boolean) => {
      unlocked = available;
      listeners.forEach(listener =>
        listener({ kind: 'protectedData', available }),
      );
    };
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => unlocked,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      begin: async () => true,
      isActive: async () => true,
      end: () => {},
    });
    try {
      const signal = new AbortController().signal;
      const usesPlan = action === 'source deletion with ChatGPT Plan selected';
      const deletesSource = action.startsWith('source deletion');
      const option = usesPlan ? plan : apple;
      const current = selectionOf(option);
      const previous = selectionOf(usesPlan ? apple : plan);
      const { original, chosen, related, unrelated } =
        await seedPreviousConversationArchive(connection.database, {
          previous,
          current,
          opening: action === 'absent opening' ? undefined : first,
          includeSources: deletesSource,
          signal,
        });
      connection.close();

      connection = openSqliteTestDatabase(path);
      const database = guardedNativeDatabase(connection.database);
      const storage = createConversationArtifactStorage(
        database,
        owner => owner === database,
      );
      const model = jest.fn(async () => ({
        status: 'ready' as const,
        selection: current,
        provider: option.provider,
        modelId: option.modelId,
        option,
        recipient: 'Synthetic device',
        remoteProcessing: false,
      }));
      const options = createConversationSessionOptions({
        loadLocalData: async () => ({
          ...localData([]).data,
          openConversationArtifactStorage: async () => storage,
        }),
        selectedAi: model,
        registry: new LocalEvidenceReferenceRegistry(),
      });
      const send = jest.fn(
        async (...args: Parameters<ConversationScreenProps['onSend']>) => {
          expect(args[0]).toBe('Synthetic newly authored request');
          expect(args[3]?.retentionSession?.id).toBe(chosen.id);
          expect(
            JSON.stringify([args[1], args[3]?.retainedHistory]),
          ).not.toMatch(
            /previous|prior-turn|already reviewed|committed final|prior authored/,
          );
          return {
            status: 'answer' as const,
            answer: 'Synthetic new reply',
            citations: [],
          };
        },
      );
      const openSource = jest.fn();
      view = await render(
        <ConversationSessionsProvider options={options}>
          <ConversationScreen
            isEntryCurrent={route}
            onBack={jest.fn()}
            onOpenSource={openSource}
            onSend={send}
          />
        </ConversationSessionsProvider>,
      );
      await expectPreviousArchive(view, {
        first,
        final,
        oldQuestion,
        hasOpening: action !== 'absent opening',
      });
      expect(
        screen.queryByTestId('conversation-reviewed-opening-a2ui'),
      ).toBeNull();
      expect(send).not.toHaveBeenCalled();
      expect(
        await storage.readProtectedPromptHistory(
          chosen.id,
          chosen.version,
          [],
          signal,
        ),
      ).toEqual([]);

      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic newly authored request',
      );
      const actionButton = screen.getByTestId('rag-conversation-send');
      if (actionButton.props.onComposerPress)
        await fireEvent(actionButton, 'composerPress');
      else await fireEvent.press(actionButton);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(await screen.findByText('Synthetic new reply')).toBeTruthy();
      expect(openSource).not.toHaveBeenCalled();

      const reopenedRepository = createRecordRepository(database);
      if (deletesSource) {
        // Exercise the real source cascade while the predecessor is mounted.
        await act(async () => {
          expect(
            await reopenedRepository.delete('health_observation', unrelated.id),
          ).toBe(true);
        });
        await expectPreviousArchive(view, {
          first,
          final,
          oldQuestion,
          sent: true,
        });
      }
      if (action === 'guarded delete') {
        const previousFirst = screen.getByText(first);
        await act(async () => {
          await database.execute(
            'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
            ['unrelated-write', await storage.currentGeneration()],
          );
        });
        expect(screen.getByText(first)).toBe(previousFirst);
        expect(screen.getByText(final)).toBeVisible();
      }
      await act(async () => {
        if (deletesSource)
          expect(
            await reopenedRepository.delete('health_observation', related.id),
          ).toBe(true);
        if (action === 'guarded delete')
          await database.execute(
            'DELETE FROM conversation_artifact_sessions WHERE id = ?',
            [original.id],
          );
        if (action === 'revoke and recover') protect(false);
        if (action === 'owned delete' || action === 'absent opening')
          await storage.removeOwnedSession(original.id, original.version);
        if (action === 'delete') await storage.deleteSession(original.id);
        if (action === 'clear') {
          await createRecordRepository(database).deleteAllLocalData();
          notifyLocalDataCleared();
        }
      });
      if (deletesSource || action === 'revoke and recover') {
        // Lock/unlock and a source deletion (#3158) keep the predecessor.
        expect(screen.getByText(first)).toBeVisible();
        expect(screen.getByText(final)).toBeVisible();
        if (!deletesSource) await act(() => protect(true));
        expect(screen.getByText(first)).toBeVisible();
      } else
        await waitFor(() => {
          expect(screen.queryByText(first)).toBeNull();
          expect(screen.queryByText(final)).toBeNull();
        });
      if (deletesSource)
        expect(screen.getAllByText('Synthetic new reply')).toHaveLength(1);
    } finally {
      await view?.unmount();
      expect(listeners.size).toBe(0);
      AppState.currentState = appState;
      connection.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
