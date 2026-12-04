import { AppState, NativeModules } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createConversationSessionStorage } from '../../aiFeatures/integration/conversationSessionStorage';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  prependSavedHistoryDisplay,
  savedHistoryTranscript,
} from '../../ragConversation/conversationSavedHistoryDisplay';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { readStartupOverviewSavedSession } from '../startupOverviewSavedSession';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));

const firstModel = { providerId: 'synthetic-apple', modelId: 'first' };
const currentModel = { providerId: 'synthetic-plan', modelId: 'current' };
const at = '2035-01-15T00:00:00.000Z';

test('startup recovery retains the approved opening and final answer once in order', async () => {
  const f = openOpSqliteFileQueue();
  const db = guardedNativeDatabase(f.database);
  const previousPhase = AppState.currentState;
  const previousNative = NativeModules.ConversationExecutionModule;
  const signal = new AbortController().signal;
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  };
  jest.mocked(getGenericPassword).mockResolvedValue({
    service: 'com.orot.mobile.provider-selection.v1',
    username: 'provider-selection',
    password: JSON.stringify(currentModel),
    storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
  });
  try {
    await runMigrations(db);
    await completeCanonicalLocalStorageSetup(
      db,
      createRecordRepository(db),
      () => true,
    );
    const archive = createConversationArtifactStorage(
      db,
      owner => owner === db,
    );
    const prior = await archive.continuousSession(
      firstModel,
      'first-owner',
      at,
      signal,
    );
    const turn = {
      id: 'approved-turn',
      sessionId: prior.id,
      sessionVersion: prior.version,
      question: 'Synthetic question',
      createdAt: at,
    };
    await archive.startRequest(turn);
    await archive.writeReviewedOpening({
      id: turn.id,
      sessionId: prior.id,
      version: prior.version,
      createdAt: at,
      opening: { callId: 'opening', text: 'Synthetic approved opening' },
      current: () => true,
      signal,
    });
    await archive.append({
      ...turn,
      ...firstModel,
      status: 'complete',
      answer: 'Synthetic final answer',
      sources: [],
    });
    const active = await archive.continuousSession(
      currentModel,
      'active-owner',
      at,
      signal,
    );
    await archive.startRequest({
      id: 'pending',
      sessionId: active.id,
      sessionVersion: active.version,
      question: 'Synthetic pending question',
      createdAt: at,
    });
    const receipt = await readStartupOverviewSavedSession({
      database: db,
      isCurrentDatabase: owner => owner === db,
      signal,
    });
    if (receipt.status !== 'admitted') throw new Error('Missing startup lease');
    expect(receipt.lease.id).toBe(active.id);
    expect(await receipt.confirm()).toBe(true);
    // Canonical admission recovers the pending request before the old display is read.
    const open = createConversationSessionStorage(
      async () =>
        ({
          openConversationArtifactStorage: async () => archive,
        }) as AiFeatureLocalData,
    );
    const ready = await open();
    expect(
      await ready.continuousSession(currentModel, 'unused', at, signal),
    ).toEqual(active);
    expect(
      await archive.listInterruptedRequests(active.id, active.version),
    ).toMatchObject([
      { id: 'pending', interruptionReason: 'process-interrupted' },
    ]);
    // Recovery only interrupts the pending request; it deletes no report, so
    // the owner stays current and the startup result may be handed off.
    expect(await receipt.confirm()).toBe(true);
    expect(receipt.unchanged()).toBe(true);
    const predecessor = await archive.readConversationDisplayPredecessor(
      receipt.lease,
      signal,
    );
    expect(predecessor).toMatchObject({ id: prior.id, version: prior.version });
    if (!predecessor) throw new Error('Missing predecessor');
    const read = conversationSavedHistoryDisplayOption(async () => archive);
    const rows = (await read(predecessor.id, predecessor.version, signal)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: turn.id,
      kind: 'answer',
      initialResponse: { text: 'Synthetic approved opening' },
      answer: 'Synthetic final answer',
    });
    let id = 0;
    const messages = savedHistoryTranscript(
      prependSavedHistoryDisplay(rows, [], () => --id),
      [],
    );
    expect(messages.map(message => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(messages[0]?.content).toBe('Synthetic question');
    expect(messages[1]).toMatchObject({
      initialResponse: { text: 'Synthetic approved opening' },
      content: 'Synthetic final answer',
    });
  } finally {
    AppState.currentState = previousPhase;
    NativeModules.ConversationExecutionModule = previousNative;
    f.close();
    jest.clearAllMocks();
  }
});
