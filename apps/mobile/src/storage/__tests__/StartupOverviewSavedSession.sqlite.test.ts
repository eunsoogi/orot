import { seedInterruptedStartupConversation } from '../__fixtures__/seedInterruptedStartupConversation';
import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createConversationSessionStorage } from '../../aiFeatures/integration/conversationSessionStorage';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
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

const selection = {
  providerId: 'apple-foundation-models',
  modelId: 'apple-foundation-models-system-default',
};

function gate() {
  let release!: () => void;
  const reached = new Promise<void>(resolve => {
    release = resolve;
  });
  return { reached, release };
}

test.each([
  'stable',
  'same-pointer canonical admission',
  'canonical model rollover',
  'live request and started tool',
  'missing pointer',
  'different model',
  'hidden session',
  'other handle',
  'writer',
  'pending startup writer',
  'protection lost while writer pending',
  'selection ABA',
  'denied',
  'silent lock',
  'owner replaced',
  'cancelled',
] as const)(
  'protected startup display matches only an existing exact session: %s',
  async mode => {
    const f = openOpSqliteFileQueue();
    const raw = f.database;
    const db = guardedNativeDatabase(raw);
    const evidence: string[] = [];
    let current = true;
    let unlocked = mode !== 'denied';
    const controller = new AbortController();
    const priorPhase = AppState.currentState;
    const priorNative = NativeModules.ConversationExecutionModule;
    AppState.currentState = 'active';
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: async () => unlocked,
      addListener: () => {},
      removeListeners: () => {},
    };
    const stored =
      mode === 'different model'
        ? { ...selection, modelId: 'synthetic-other-model' }
        : selection;
    jest.mocked(getGenericPassword).mockResolvedValue({
      service: 'com.orot.mobile.provider-selection.v1',
      username: 'provider-selection',
      password: JSON.stringify(stored),
      storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    });
    jest.mocked(setGenericPassword).mockResolvedValue({
      service: 'com.orot.mobile.provider-selection.v1',
      storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    });
    try {
      await runMigrations(db);
      await completeCanonicalLocalStorageSetup(
        db,
        createRecordRepository(db),
        () => true,
      );
      const archive = createConversationArtifactStorage(db);
      const signal = controller.signal;
      const expected =
        mode === 'missing pointer'
          ? undefined
          : await archive.continuousSession(
              selection,
              'synthetic-archived-owner',
              '2035-01-15T00:00:00.000Z',
              signal,
            );
      if (mode === 'hidden session') await archive.hideSession(expected!.id);
      if (mode === 'live request and started tool')
        await seedInterruptedStartupConversation(archive, expected!);
      f.delayWorker(async sql => {
        evidence.push(sql);
      });
      const transaction = jest.spyOn(raw, 'transaction');
      const startupWriter =
        mode === 'pending startup writer' ||
        mode === 'protection lost while writer pending';
      const writerEntered = gate();
      const writerExit = gate();
      const writer = startupWriter
        ? db.transaction(async tx => {
            await tx.execute(
              'CREATE TABLE synthetic_startup_writer (id INTEGER)',
            );
            writerEntered.release();
            await writerExit.reached;
          })
        : undefined;
      if (writer) {
        await writerEntered.reached;
        evidence.length = 0;
      }
      const reading = readStartupOverviewSavedSession({
        database: db,
        isCurrentDatabase: candidate => current && candidate === db,
        signal,
      });
      if (writer) {
        try {
          if (mode === 'protection lost while writer pending') {
            DeviceEventEmitter.emit('ConversationExecutionChanged', {
              kind: 'protectedData',
              available: false,
            });
            await expect(reading).resolves.toEqual({ status: 'unavailable' });
          }
          expect(evidence).toEqual([]);
        } finally {
          writerExit.release();
          await writer;
        }
        if (mode === 'protection lost while writer pending') return;
      }
      const receipt = await reading;
      if (mode === 'stable') {
        // The exact pointer and session are selected in a single statement.
        expect(evidence).toHaveLength(3);
        expect(transaction).not.toHaveBeenCalled();
      }
      expect(
        evidence.every(sql =>
          /^(SELECT|PRAGMA data_version)/.test(sql.trimStart()),
        ),
      ).toBe(true);
      if (
        [
          'missing pointer',
          'hidden session',
          'different model',
          'denied',
        ].includes(mode)
      ) {
        expect(receipt).toEqual({ status: 'unavailable' });
        if (mode === 'denied') expect(evidence).toEqual([]);
        return;
      }
      if (receipt.status !== 'admitted')
        throw new Error('Missing scoped synthetic lease.');
      const generation = await archive.currentGeneration();
      expect(receipt.lease).toEqual({
        id: expected!.id,
        version: expected!.version,
        generation,
      });
      if (
        mode === 'same-pointer canonical admission' ||
        mode === 'canonical model rollover' ||
        mode === 'live request and started tool'
      ) {
        const open = createConversationSessionStorage(
          async () =>
            ({
              openConversationArtifactStorage: async () => archive,
            }) as AiFeatureLocalData,
        );
        const ready = await open();
        const canonical = await ready.continuousSession(
          mode === 'canonical model rollover'
            ? { ...selection, modelId: 'other' }
            : selection,
          'synthetic-latest',
          '2035-01-15T00:00:00.000Z',
          signal,
        );
        expect(canonical.id === expected?.id).toBe(
          mode !== 'canonical model rollover',
        );
        if (mode === 'live request and started tool') {
          expect(
            await archive.listInterruptedRequests(
              canonical.id,
              canonical.version,
            ),
          ).toMatchObject([
            { id: 'active-request', interruptionReason: 'process-interrupted' },
          ]);
          expect(await archive.readToolTurns(canonical.id)).toMatchObject([
            { toolEvents: [{ status: 'interrupted' }] },
          ]);
        }
      }
      if (mode === 'other handle') {
        const outside = openSqliteTestDatabase(f.filename);
        try {
          await outside.database.execute(
            'CREATE TABLE synthetic_external_writer (id INTEGER)',
          );
        } finally {
          outside.close();
        }
      }
      if (mode === 'writer')
        await db.execute('CREATE TABLE synthetic_guarded_writer (id INTEGER)');
      if (mode === 'selection ABA') {
        await providerSelectionStore.save({
          ...selection,
          modelId: 'synthetic-other',
        });
        await providerSelectionStore.save(selection);
      }
      if (mode === 'owner replaced') current = false;
      if (mode === 'cancelled') controller.abort();
      if (mode === 'silent lock') {
        const entered = gate();
        const continueRead = gate();
        f.delayWorker(async sql => {
          if (sql !== 'PRAGMA data_version') return;
          entered.release();
          await continueRead.reached;
        });
        const confirming = receipt.confirm();
        await entered.reached;
        unlocked = false;
        continueRead.release();
        expect(await confirming).toBe(false);
      }
      const confirms =
        mode === 'stable' ||
        mode === 'same-pointer canonical admission' ||
        mode === 'pending startup writer';
      expect(await receipt.confirm()).toBe(confirms);
      expect(receipt.current()).toBe(confirms);
      if (mode === 'stable') {
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        });
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: true,
        });
        expect(await receipt.confirm()).toBe(false);
      }
      receipt.retire();
    } finally {
      controller.abort();
      await f.close();
      AppState.currentState = priorPhase;
      NativeModules.ConversationExecutionModule = priorNative;
      jest.clearAllMocks();
    }
  },
);
