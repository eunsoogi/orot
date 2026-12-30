import { pairRows } from '../../../test-support/pairRows';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { observeSharedDatabase } from '../../storage/sharedDatabaseDiagnostics';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { subscribeRecentSourceSaved } from '../../storage/recentSourceEvents';
import { createMedicalDocumentImportService } from '../medicalDocumentImportService';
import {
  discardMedicalDocumentFromLifecycle,
  endMedicalDocumentDeletion,
  startMedicalDocumentDeletion,
} from '../medicalDocumentLifecycle';
import { medicalDocumentSaveSettlement } from '../medicalDocumentSaveRecovery';
import { syntheticCheckupDocument } from '../testSupport/syntheticCheckupDocument';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

const modes = [
  'save',
  'cancel',
  'retired before seal',
  'owner retires after save',
  'observed owner retires after save',
  'clear starts after save',
  'unknown owner',
  'failed acknowledgement',
] as const;
const cases = pairRows(['files', 'photos'] as const, modes);

test.each(cases)(
  '%s settles an owned document save (%s)',
  async (source, mode) => {
    const fixture = openFinalSaveSqlite(true);
    const document = syntheticCheckupDocument(
      undefined,
      source === 'files' ? 'synthetic.pdf' : 'synthetic.png',
    );
    let current = true;
    let knownOwner = true;
    let clearing = false;
    const atCommit: boolean[] = [];
    const saved = jest.fn();
    const stop = subscribeRecentSourceSaved(saved);
    try {
      await runMigrations(fixture.database);
      const observed = mode === 'observed owner retires after save';
      if (observed) setDiagnostics({ enabled: true, report: jest.fn() });
      const database = observed
        ? observeSharedDatabase(fixture.database)
        : fixture.database;
      const repository = createRecordRepository(database);
      const lookup = jest.spyOn(repository.sourceRecords, 'findByContentHash');
      const pick = jest.fn().mockResolvedValue(document);
      const discard = jest.fn(async () => {
        discardMedicalDocumentFromLifecycle(document.id);
      });
      const service = createMedicalDocumentImportService({
        loadRepository: async () => repository,
        isCurrentRepository: owner =>
          knownOwner ? current && owner === repository : (undefined as never),
        retainedConversationSourceIds: async () => [],
        pick,
        fileDeletion: {
          reconcile: async () => {},
          ensureOriginal: async () => {},
          stage: async () => {},
          restore: async () => {},
          commit: async () => {},
          discard,
        },
      });
      const stage = await service.selectDocument(source);
      expect(pick).toHaveBeenCalledWith(source);
      expect(stage).toBe(document);
      fixture.hooks.beforeCommit = () => atCommit.push(current && !clearing);
      if (mode === 'retired before seal')
        fixture.hooks.afterStatement = sql => {
          if (/^INSERT INTO evidence_spans/i.test(sql)) current = false;
        };
      if (mode === 'owner retires after save' || observed)
        fixture.hooks.afterCallback = () => {
          current = false;
        };
      if (mode === 'clear starts after save')
        fixture.hooks.afterCallback = () => {
          startMedicalDocumentDeletion();
          clearing = true;
        };
      if (mode === 'unknown owner') knownOwner = false;
      if (mode === 'failed acknowledgement')
        fixture.hooks.afterCallback = () => {
          throw new Error('Synthetic unacknowledged save.');
        };

      const committed =
        mode === 'save' ||
        mode === 'owner retires after save' ||
        observed ||
        mode === 'clear starts after save' ||
        mode === 'failed acknowledgement';
      if (mode === 'save') {
        await expect(service.saveDocument(document)).resolves.toBe('saved');
      } else if (mode === 'cancel') {
        await expect(
          service.discardDocument(document),
        ).resolves.toBeUndefined();
        expect(discard).toHaveBeenCalledTimes(1);
        expect(discard).toHaveBeenCalledWith(document.id);
        await expect(service.saveDocument(document)).rejects.toMatchObject({
          code: 'STALE_DOCUMENT',
        });
      } else {
        await expect(service.saveDocument(document)).rejects.toMatchObject({
          code:
            mode === 'failed acknowledgement'
              ? 'SAVE_FAILED'
              : 'STALE_DOCUMENT',
        });
      }

      expect(atCommit).toEqual(committed ? [true] : []);
      expect(saved).toHaveBeenCalledTimes(mode === 'save' ? 1 : 0);
      expect(lookup).toHaveBeenCalledTimes(
        mode === 'cancel' || mode === 'unknown owner' ? 0 : 1,
      );
      expect(
        fixture.sibling
          .prepare('SELECT id FROM source_records WHERE id = ?')
          .get(document.id),
      ).toEqual(committed ? { id: document.id } : undefined);
      expect(
        await repository.evidenceSpans.listForSourceRecord(document.id),
      ).toHaveLength(committed ? 1 : 0);
      if (mode === 'failed acknowledgement') {
        // The user may close review after an unacknowledged request. Do not
        // discard a file whose proved persisted source is retained.
        await expect(
          service.discardDocument(document),
        ).resolves.toBeUndefined();
        expect(discard).not.toHaveBeenCalled();
      }
    } finally {
      if (clearing) endMedicalDocumentDeletion();
      discardMedicalDocumentFromLifecycle(document.id);
      stop();
      fixture.close();
      jest.restoreAllMocks();
    }
  },
);

test('the required default save guard rejects a transaction without native settlement', async () => {
  const fixture = openFinalSaveSqlite(false);
  try {
    await runMigrations(fixture.database);
    const repository = createRecordRepository(fixture.database);
    const settlement = medicalDocumentSaveSettlement(true);
    const write = jest.fn();
    await expect(
      repository.transaction(async (_writer, sql) => {
        const seal = settlement.seal(sql, () => {});
        write();
        seal();
      }),
    ).rejects.toMatchObject({ code: 'SAVE_FAILED' });
    expect(write).not.toHaveBeenCalled();
    expect(settlement.canRecoverDuplicate()).toBe(false);
  } finally {
    fixture.close();
  }
});
