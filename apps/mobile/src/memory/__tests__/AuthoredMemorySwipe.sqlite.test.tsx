import { createAgentMemory } from '@orot/agent-memory';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, PanResponder, Platform } from 'react-native';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';
import { processStatementMemoryJobs } from '../userStatementMemoryProcessing';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../ragConversation/conversationExecutionNative');

test('the stock saved Memory list reveals Delete and confirms exact authored deletion', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const connection = createHealthEvidenceTestDatabase();
  const db = connection.database;
  let mounted: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await runMigrations(db);
    const repository = createRecordRepository(db);
    await completeCanonicalLocalStorageSetup(db, repository, () => true);
    const artifact = createConversationArtifactStorage(db);
    const sessionId = 'synthetic-session';
    await artifact.createSession(sessionId, await artifact.currentGeneration());
    const turn = {
      id: 'synthetic-authored-original',
      sessionId,
      status: 'complete' as const,
      createdAt: '2026-11-01T10:00:00.000Z',
      providerId: 'synthetic',
      modelId: 'synthetic',
      question: '저는 짧은 설명을 선호합니다',
      answer: 'Synthetic answer',
      sources: [],
    };
    await artifact.append(turn);
    const engine = await createAgentMemory({
      storage: new SqlCipherAgentMemoryStorage(db),
      embedder: {
        embed: async (texts: string[]) =>
          texts.map(() => new Float32Array([1, 0])),
      },
    });
    await processStatementMemoryJobs(db, engine);
    await engine.close();

    jest.mocked(conversationExecutionNative).mockReturnValue({
      currentPhase: () => 'active',
      bridgeAvailable: true,
      end() {},
      begin: async () => false,
      isActive: async () => false,
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
    });
    const load = () => readSavedLocalMemoryDatabase(db, () => true);
    const [row] = await load();
    expect(row?.provenance.reviewState).toBe('user_stated');
    const id = row!.id;
    const pan = jest.spyOn(PanResponder, 'create');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mounted = await render(
      <SavedMemoryBrowser
        load={load}
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
      />,
    );
    expect(await screen.findByTestId('saved-memory-entry-' + id)).toBeVisible();
    expect(screen.getByTestId('saved-memory-swipe-' + id)).toBeVisible();
    const handlers = pan.mock.calls.at(-1)![0];
    type Inputs = Parameters<
      NonNullable<typeof handlers.onPanResponderRelease>
    >;
    const event = {} as Inputs[0];
    const gesture = { dx: -92, dy: 1, numberActiveTouches: 1 } as Inputs[1];
    await act(() => {
      handlers.onPanResponderGrant?.(event, gesture);
      handlers.onPanResponderMove?.(event, gesture);
      handlers.onPanResponderRelease?.(event, gesture);
    });
    expect(alert).not.toHaveBeenCalled();
    expect(await load()).toHaveLength(1);
    await fireEvent.press(
      await screen.findByTestId('saved-memory-delete-' + id),
    );
    expect(await load()).toHaveLength(1);
    const destructive = alert.mock.calls
      .at(-1)?.[2]
      ?.find(button => button.style === 'destructive');
    expect(destructive).toBeDefined();
    await act(async () => {
      await destructive?.onPress?.();
    });
    expect(screen.queryByTestId('saved-memory-entry-' + id)).toBeNull();
    expect(await load()).toEqual([]);
    expect(await artifact.read(turn.id)).toEqual(turn);
  } finally {
    await mounted?.unmount();
    AppState.currentState = previous;
    jest.restoreAllMocks();
    connection.close();
  }
});
