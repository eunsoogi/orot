import { NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { deferred } from '../../../test-support/deferred';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createMedicalDocumentImportService } from '../medicalDocumentImportService';
import {
  medicalDocumentFileDeletion,
  serializeFileOperation,
} from '../medicalDocumentNativeBridge';

test.each(['files', 'photos'] as const)(
  'only the current picker owner can reconcile originals at dispatch (%s)',
  source =>
    withMigratedDatabase(async ({ database }) => {
      const repository = createRecordRepository(database);
      const previous = NativeModules.MedicalDocumentImportModule;
      let current = true;
      const nativePicker = jest.fn(async () => null);
      const photoPicker = jest.fn(async () => null);
      const nativeReconcile = jest.fn(async () => undefined);
      NativeModules.MedicalDocumentImportModule = {
        pickMedicalDocument: nativePicker,
        pickMedicalDocumentPhoto: photoPicker,
        reconcileMedicalDocumentFiles: nativeReconcile,
      };
      const service = createMedicalDocumentImportService({
        loadRepository: async () => repository,
        isCurrentRepository: candidate => current && candidate === repository,
        retainedConversationSourceIds: async () => [],
      });
      const blocked = deferred();
      const queued = deferred();
      const reconcile = medicalDocumentFileDeletion.reconcile;
      const spy = jest
        .spyOn(medicalDocumentFileDeletion, 'reconcile')
        .mockImplementation((...args) => {
          const result = reconcile(...args);
          queued.resolve();
          return result;
        });
      const occupied = serializeFileOperation(() => blocked.promise);
      try {
        const settled = Promise.allSettled([service.selectDocument(source)]);
        await queued.promise;
        current = false;
        blocked.resolve();
        await occupied;
        expect(await settled).toMatchObject([
          { status: 'rejected', reason: { code: 'IMPORT_FAILED' } },
        ]);
        expect(nativeReconcile).not.toHaveBeenCalled();
        expect(nativePicker).not.toHaveBeenCalled();
        expect(photoPicker).not.toHaveBeenCalled();

        current = true;
        await expect(service.selectDocument(source)).resolves.toBeNull();
        expect(nativeReconcile).toHaveBeenCalledTimes(1);
        expect(nativePicker).toHaveBeenCalledTimes(source === 'files' ? 1 : 0);
        expect(photoPicker).toHaveBeenCalledTimes(source === 'photos' ? 1 : 0);
      } finally {
        blocked.resolve();
        await occupied;
        spy.mockRestore();
        if (previous === undefined)
          delete NativeModules.MedicalDocumentImportModule;
        else NativeModules.MedicalDocumentImportModule = previous;
      }
    }),
);
