import '../../../test-support/mocks/localAndMemoryStorage';
import { NativeModules } from 'react-native';
import type { RecordRepository } from '@orot/storage';
import { deferred } from '../../../test-support/deferred';
import {
  getProtectedMedicalDocumentSourceIds,
  markMedicalDocumentPersisted,
  medicalDocumentFileDeletion,
  medicalDocumentNativeBridge,
} from '../medicalDocumentNativeBridge';
import type { StagedMedicalDocument } from '../medicalDocumentNativeBridge';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { everythingUnfinished } from '../../localDataClear/clearMarker';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';

const stagedDocument: StagedMedicalDocument = {
  id: '77777777-7777-4777-8777-777777777777',
  displayName: 'synthetic-pending-note.txt',
  contentHash: `sha256:${'c'.repeat(64)}`,
  sections: [
    {
      id: '88888888-8888-4888-8888-888888888888',
      text: 'Synthetic pending note',
      startOffset: 0,
      endOffset: 22,
    },
  ],
};

test('keeps a selected original protected until a fresh database snapshot reconciles it', async () => {
  const previousNativeModule = NativeModules.MedicalDocumentImportModule;
  let resolvePick!: (document: StagedMedicalDocument) => void;
  const pickResult = new Promise<StagedMedicalDocument>(resolve => {
    resolvePick = resolve;
  });
  const reconcileMedicalDocumentFiles = jest.fn().mockResolvedValue(undefined);
  NativeModules.MedicalDocumentImportModule = {
    pickMedicalDocument: jest.fn(() => pickResult),
    discardMedicalDocument: jest.fn().mockResolvedValue(undefined),
    ensureMedicalDocumentOriginal: jest.fn().mockResolvedValue(undefined),
    reconcileMedicalDocumentFiles,
    stageMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
    restoreMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
    commitMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
  };

  try {
    const picking = medicalDocumentNativeBridge.pick();
    const selectionSnapshot = Promise.resolve(
      getProtectedMedicalDocumentSourceIds(),
    );
    resolvePick(stagedDocument);
    await expect(picking).resolves.toEqual(stagedDocument);
    await expect(selectionSnapshot).resolves.toEqual([stagedDocument.id]);

    markMedicalDocumentPersisted(stagedDocument.id);
    await medicalDocumentFileDeletion.reconcile([]);
    expect(reconcileMedicalDocumentFiles).toHaveBeenLastCalledWith([
      stagedDocument.id,
    ]);
    await expect(getProtectedMedicalDocumentSourceIds()).resolves.toEqual([
      stagedDocument.id,
    ]);

    await medicalDocumentFileDeletion.reconcile([stagedDocument.id]);
    await expect(getProtectedMedicalDocumentSourceIds()).resolves.toEqual([]);
  } finally {
    if (previousNativeModule === undefined) {
      delete NativeModules.MedicalDocumentImportModule;
    } else {
      NativeModules.MedicalDocumentImportModule = previousNativeModule;
    }
  }
});

test('keeps an unsaved original and its protection after local deletion rolls back', async () => {
  const previousNativeModule = NativeModules.MedicalDocumentImportModule;
  const activeDocument = {
    ...stagedDocument,
    id: '99999999-9999-4999-8999-999999999999',
  };
  const reconcileMedicalDocumentFiles = jest.fn().mockResolvedValue(undefined);
  const removeFiles = jest.fn(async () => []);
  NativeModules.MedicalDocumentImportModule = {
    pickMedicalDocument: jest.fn().mockResolvedValue(activeDocument),
    discardMedicalDocument: jest.fn().mockResolvedValue(undefined),
    ensureMedicalDocumentOriginal: jest.fn().mockResolvedValue(undefined),
    reconcileMedicalDocumentFiles,
    stageMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
    restoreMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
    commitMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
  };

  const deletionFailure = new Error('Synthetic local deletion failure.');
  const repository = {
    list: jest.fn().mockResolvedValue([]),
    deleteAllLocalData: jest.fn().mockRejectedValue(deletionFailure),
  } as unknown as RecordRepository;
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue({
    execute: jest.fn().mockResolvedValue({ rows: [] }),
  } as never);
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  await medicalDocumentNativeBridge.pick();

  try {
    await expect(removeAllLocalDataWithMemory({ removeFiles })).rejects.toBe(
      deletionFailure,
    );

    expect(removeFiles).not.toHaveBeenCalled();
    await medicalDocumentFileDeletion.reconcile([]);
    expect(reconcileMedicalDocumentFiles).toHaveBeenLastCalledWith([
      activeDocument.id,
    ]);
    await expect(getProtectedMedicalDocumentSourceIds()).resolves.toEqual([
      activeDocument.id,
    ]);
  } finally {
    await medicalDocumentNativeBridge.discard(activeDocument.id);
    if (previousNativeModule === undefined) {
      delete NativeModules.MedicalDocumentImportModule;
    } else {
      NativeModules.MedicalDocumentImportModule = previousNativeModule;
    }
  }
});

test('retires the whole document batch before failed cleanup can interleave', async () => {
  const previousNativeModule = NativeModules.MedicalDocumentImportModule;
  const firstDocument = {
    ...stagedDocument,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  };
  const secondDocument = {
    ...stagedDocument,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  };
  const removalStarted = deferred();
  const removal = deferred();
  const reconcileMedicalDocumentFiles = jest.fn().mockResolvedValue(undefined);
  NativeModules.MedicalDocumentImportModule = {
    pickMedicalDocument: jest
      .fn()
      .mockResolvedValueOnce(firstDocument)
      .mockResolvedValueOnce(secondDocument),
    discardMedicalDocument: jest.fn().mockResolvedValue(undefined),
    ensureMedicalDocumentOriginal: jest.fn().mockResolvedValue(undefined),
    reconcileMedicalDocumentFiles,
    stageMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
    restoreMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
    commitMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
  };

  const repository = {
    list: jest.fn().mockResolvedValue([]),
    deleteAllLocalData: jest.fn().mockResolvedValue({ sourceRecordIds: [] }),
  } as unknown as RecordRepository;
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue({
    execute: jest.fn().mockResolvedValue({
      rows: [{ value: JSON.stringify(everythingUnfinished) }],
    }),
  } as never);
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  await medicalDocumentNativeBridge.pick();
  await medicalDocumentNativeBridge.pick();

  try {
    const deletion = removeAllLocalDataWithMemory({
      removeFiles: async () => {
        removalStarted.resolve();
        await removal.promise;
        throw new Error('Synthetic native cleanup failure.');
      },
    });
    await removalStarted.promise;
    const interleavedReconcile = medicalDocumentFileDeletion.reconcile([]);
    removal.resolve();

    await expect(deletion).resolves.toEqual({ files: 'unsettled' });
    await interleavedReconcile;

    expect(reconcileMedicalDocumentFiles).toHaveBeenLastCalledWith([]);
    await expect(getProtectedMedicalDocumentSourceIds()).resolves.toEqual([]);
  } finally {
    await medicalDocumentNativeBridge.discard(firstDocument.id);
    await medicalDocumentNativeBridge.discard(secondDocument.id);
    if (previousNativeModule === undefined) {
      delete NativeModules.MedicalDocumentImportModule;
    } else {
      NativeModules.MedicalDocumentImportModule = previousNativeModule;
    }
  }
});
