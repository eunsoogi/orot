import '../../../test-support/mocks/safeArea';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import {
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { ArchivedPairedDetailsSurface } from '../ArchivedPairedDetailsSurface';
import {
  ConversationA2UILocalDraftOwner,
  useConversationA2UILocalDraftOwner,
} from '../conversationA2UILocalDraftOwner';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import type { ConversationSessions } from '../conversationSessions';
import {
  answer,
  archivedShape,
  artifactId,
  closeFirstShortArchiveModal,
  createdAt,
  detail1,
  detail2,
  sessionId,
  title1,
  title2,
} from '../testSupport/archivedPairedDetailsLayoutFixture';
test.each([
  'open',
  'short',
  'removed',
  'native lock',
  'stale facade',
  'visible delete',
  'replacement',
] as const)(
  'restores one exact archive-owned detail through the real storage reader: %s',
  async mode => {
    const f = await healthContextFixture();
    const stateListeners = new Set<() => void>();
    const nativeListeners = new Set<(e: ConversationExecutionEvent) => void>();
    const nativeProbe = jest.fn(async () => true);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      begin: async () => false,
      end() {},
      isActive: async () => false,
      protectedDataAvailable: nativeProbe,
      subscribe(listener) {
        nativeListeners.add(listener);
        return () => {
          nativeListeners.delete(listener);
        };
      },
    });
    const subscribe = (listener: () => void) => {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    };
    const ownsRoute = Object.assign(() => true, {
      route: { isCurrent: () => true, subscribe },
    });
    const previousAppState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      const guarded = guardedNativeDatabase(f.database);
      const owner = agentMemoryDatabaseFacade(guarded);
      let active = owner;
      const reads = jest.spyOn(owner, 'execute');
      const storage = createConversationArtifactStorage(
        owner,
        database => database === active,
      );
      await storage.createSession(sessionId, await storage.currentGeneration());
      const original = {
        id: artifactId,
        sessionId,
        createdAt,
        question: '예시를 보여 줘.',
        sessionVersion: 0,
      };
      await storage.startRequest(original);
      await storage.append({
        ...original,
        status: 'complete',
        answer,
        sources: [],
        citations: [],
        providerId: 'synthetic',
        modelId: 'synthetic',
        archivedA2UILayout: archivedShape(),
      });
      const read = conversationSavedHistoryDisplayOption(async () => storage);
      const selected = await read(sessionId, 0, new AbortController().signal);
      let stored = selected.rows[0];
      if (stored?.kind !== 'answer' || !stored.archivedA2UIPresentation)
        throw new Error('Protected v8 display is unavailable.');
      const root = stored.archivedA2UIPresentation;
      const store = {
        subscribe,
        savedReportLease: () => ({ id: sessionId, version: 0 }),
        getSnapshot: () => ({
          activeId: 1,
          sessions: [
            {
              id: 1,
              draft: '',
              savedHistoryDisplay: [
                { row: stored, questionId: -1, answerId: -2 },
              ],
            },
          ],
        }),
        ownsActiveSession: () => true,
      } as unknown as ConversationSessions;
      const Harness = ({ archived = root }: { archived?: typeof root }) => {
        const sheetOwner = useConversationA2UILocalDraftOwner(store, 1, [
          ownsRoute,
          ownsRoute,
        ]);
        return (
          <ConversationA2UILocalDraftOwner.Provider value={sheetOwner}>
            <ArchivedPairedDetailsSurface root={archived} />
          </ConversationA2UILocalDraftOwner.Provider>
        );
      };
      const short = mode === 'short';
      const ui = await render(
        short ? (
          <NavigationGeometryProvider>
            <Harness />
          </NavigationGeometryProvider>
        ) : (
          <Harness />
        ),
      );
      const nativeBody = short ? mockMeasuredModalBody() : undefined;
      try {
        expect(nativeProbe).not.toHaveBeenCalled();
        expect(screen.queryByText(detail1)).toBeNull();
        const presenter = short
          ? screen.getByTestId(modalWindowSensorID, {
              includeHiddenElements: true,
            })
          : undefined;
        if (presenter)
          await fireEvent(presenter, 'geometryChange', {
            nativeEvent: tallModalPresenter(),
          });
        if (mode === 'removed')
          await f.database.execute(
            'INSERT INTO conversation_deleted_artifacts (id) VALUES (?)',
            [artifactId],
          );
        if (mode === 'stale facade')
          active = agentMemoryDatabaseFacade(guardedNativeDatabase(f.database));
        reads.mockClear();
        await fireEvent.press(screen.getByRole('button', { name: title2 }));
        if (mode === 'stale facade') {
          expect(reads).not.toHaveBeenCalled();
          expect(nativeProbe).not.toHaveBeenCalled();
        }
        if (mode === 'removed' || mode === 'stale facade') {
          expect(screen.queryByRole('button', { name: title2 })).toBeNull();
          expect(screen.getByText(detail1)).toBeTruthy();
          expect(screen.getByText(detail2)).toBeTruthy();
        } else {
          expect(screen.getByText(detail2)).toBeTruthy();
          expect(screen.queryByText(detail1)).toBeNull();
          if (presenter) {
            reads.mockClear();
            await closeFirstShortArchiveModal(presenter);
            expect(reads).not.toHaveBeenCalled();
            expect(nativeListeners.size).toBe(0);
          }
          if (mode === 'replacement') {
            stored = (await read(sessionId, 0, new AbortController().signal))
              .rows[0];
            if (stored?.kind !== 'answer' || !stored.archivedA2UIPresentation)
              throw new Error('Expected refreshed archive.');
            await ui.rerender(
              <Harness archived={stored.archivedA2UIPresentation} />,
            );
            expect(screen.queryByText(detail2)).toBeNull();
            await fireEvent.press(screen.getByRole('button', { name: title1 }));
            expect(screen.getByText(detail1)).toBeTruthy();
          }
          if (mode === 'visible delete') {
            await act(async () => {
              await guarded.execute(
                'DELETE FROM conversation_artifacts WHERE id = ?',
                [artifactId],
              );
            });
            expect(screen.queryByText(detail2)).toBeNull();
            expect(nativeListeners.size).toBe(0);
          }
          if (mode === 'native lock') {
            await act(() => {
              for (const available of [false, true])
                [...nativeListeners].forEach(listener =>
                  listener({ kind: 'protectedData', available }),
                );
            });
            // A lock notification keeps the open detail.
            expect(screen.getByText(detail2)).toBeTruthy();
          }
        }
      } finally {
        nativeBody?.restore();
        await ui.unmount();
        expect(nativeListeners.size).toBe(0);
      }
    } finally {
      AppState.currentState = previousAppState;
      await f.close();
    }
  },
);
