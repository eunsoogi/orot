import '../../../test-support/mocks/localAndMemoryStorage';
import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, renderHook } from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import type { AgentMemoryService } from '@orot/agent-memory';
import { deferred } from '../../../test-support/deferred';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { createMedicalDocumentImportService } from '../medicalDocumentImportService';
import { currentMedicalDocumentGeneration } from '../medicalDocumentLifecycle';
import {
  getProtectedMedicalDocumentSourceIds,
  medicalDocumentNativeBridge,
  type StagedMedicalDocument,
} from '../medicalDocumentNativeBridge';
import { useMedicalDocumentImport } from '../useMedicalDocumentImport';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const sources = ['files', 'photos'] as const;
const scenarios = [
  'cancel',
  'successful save',
  'late retired picker',
  'late committed clear',
  'settled committed clear',
  'settled rolled-back clear',
  'unrelated deletion retains a draft',
  'settled retired save',
  'failed late cleanup',
] as const;
const cases = sources.flatMap(source =>
  scenarios.map(scenario => [source, scenario] as const),
);

test.each(cases)(
  '%s keeps medical import inside its owner (%s)',
  (source, scenario) =>
    withMigratedDatabase(async ({ database }) =>
      withMigratedDatabase(async ({ database: replacementDatabase }) => {
        const repository = createRecordRepository(database);
        const replacement = createRecordRepository(replacementDatabase);
        let owner = repository;
        const previous = NativeModules.MedicalDocumentImportModule;
        const document: StagedMedicalDocument = {
          id: '77777777-7777-4777-8777-777777777777',
          displayName: source === 'photos' ? 'synthetic.png' : 'synthetic.pdf',
          contentHash: `sha256:${'a'.repeat(64)}`,
          sections: [
            {
              id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              text: 'Synthetic test',
              startOffset: 0,
              endOffset: 14,
              pageNumber: 1,
            },
          ],
        };
        const picked = deferred<StagedMedicalDocument | null>();
        const started = deferred();
        const picker = (kind: typeof source) =>
          jest.fn(() => {
            expect(kind).toBe(source);
            started.resolve();
            return picked.promise;
          });
        const files = {
          discardMedicalDocument: jest.fn(async () => {
            if (scenario === 'failed late cleanup' && owner === replacement)
              throw Object.assign(new Error('Synthetic cleanup failure'), {
                code: 'CLEANUP_FAILED',
              });
          }),
          reconcileMedicalDocumentFiles: jest.fn().mockResolvedValue(undefined),
          stageMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
          restoreMedicalDocumentDeletion: jest
            .fn()
            .mockResolvedValue(undefined),
          commitMedicalDocumentDeletion: jest.fn().mockResolvedValue(undefined),
        };
        NativeModules.MedicalDocumentImportModule = {
          ...files,
          pickMedicalDocument: picker('files'),
          pickMedicalDocumentPhoto: picker('photos'),
        };
        const deletionPrepared = deferred();
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest.mocked(openLocalStorage).mockResolvedValue(repository);
        jest.mocked(createLocalE5RagService).mockReturnValue({
          prepare: jest.fn().mockResolvedValue(undefined),
          clear: jest.fn().mockResolvedValue(undefined),
        } as never);
        const clear = () =>
          removeAllLocalDataWithMemory(
            {
              forgetAll: jest.fn().mockResolvedValue(0),
            } as unknown as AgentMemoryService,
            {
              audioDeletion: {
                // This callback is reached after the real clear advances its clock.
                reconcile: async () => deletionPrepared.resolve(),
                stage: jest.fn().mockResolvedValue(undefined),
                restore: jest.fn().mockResolvedValue(undefined),
                commit: jest.fn().mockResolvedValue(undefined),
              },
            },
          );
        let unmount: (() => Promise<unknown> | void) | undefined;
        try {
          const service = createMedicalDocumentImportService({
            loadRepository: async () => owner,
            isCurrentRepository: candidate => candidate === owner,
            retainedConversationSourceIds: async () => [],
          });
          const hook = await renderHook(() =>
            useMedicalDocumentImport(service, false),
          );
          unmount = hook.unmount;
          let selection:
            | ReturnType<typeof hook.result.current.selectMedicalDocument>
            | undefined;
          await act(async () => {
            selection = hook.result.current.selectMedicalDocument(source);
            await started.promise;
          });
          if (
            scenario === 'late retired picker' ||
            scenario === 'failed late cleanup'
          )
            owner = replacement;
          let clearing: ReturnType<typeof clear> | undefined;
          if (scenario === 'late committed clear') {
            const original = currentMedicalDocumentGeneration();
            clearing = clear();
            await deletionPrepared.promise;
            expect(currentMedicalDocumentGeneration()).toBe(original + 1);
          }
          await act(async () => {
            picked.resolve(scenario === 'cancel' ? null : document);
            await selection;
            await clearing;
          });

          if (scenario === 'settled committed clear') {
            expect(hook.result.current.stagedDocument).toBe(document);
            const save = hook.result.current.saveMedicalDocument;
            await act(async () => {
              await clear();
              await save();
            });
            expect(files.commitMedicalDocumentDeletion).toHaveBeenCalledWith(
              document.id,
            );
          }
          if (scenario === 'settled rolled-back clear') {
            const failure = new Error('synthetic rollback');
            jest
              .spyOn(repository, 'deleteAllLocalData')
              .mockRejectedValueOnce(failure);
            await act(async () => {
              await expect(clear()).rejects.toBe(failure);
            });
            expect(files.restoreMedicalDocumentDeletion).toHaveBeenCalledWith(
              document.id,
            );
          }
          if (scenario === 'unrelated deletion retains a draft') {
            await act(async () =>
              notifyLocalSourceDeleted(
                'local',
                new Set(['unrelated-synthetic-id']),
              ),
            );
          }
          if (scenario === 'settled retired save') owner = replacement;
          const admitted = [
            'successful save',
            'settled rolled-back clear',
            'unrelated deletion retains a draft',
            'settled retired save',
          ].includes(scenario);
          expect(hook.result.current.stagedDocument).toBe(
            admitted ? document : null,
          );
          const shouldSave =
            scenario === 'successful save' ||
            scenario === 'settled rolled-back clear';
          if (shouldSave || scenario === 'settled retired save') {
            await act(async () => {
              await hook.result.current.saveMedicalDocument();
            });
          }
          if (scenario === 'failed late cleanup')
            expect(hook.result.current.message).toBeTruthy();
          const retiredPick = [
            'late retired picker',
            'late committed clear',
            'failed late cleanup',
          ].includes(scenario);
          expect(files.discardMedicalDocument).toHaveBeenCalledTimes(
            retiredPick ? 1 : 0,
          );
          if (retiredPick)
            expect(files.discardMedicalDocument).toHaveBeenCalledWith(
              document.id,
            );
          expect(await getProtectedMedicalDocumentSourceIds()).toEqual(
            admitted ? [document.id] : [],
          );
          if (shouldSave)
            await expect(
              repository.sourceRecords.get(document.id),
            ).resolves.toMatchObject({
              id: document.id,
              title: document.displayName,
            });
          else
            await expect(
              repository.sourceRecords.get(document.id),
            ).resolves.toBeNull();
          await expect(
            replacement.sourceRecords.get(document.id),
          ).resolves.toBeNull();
        } finally {
          await unmount?.();
          owner = repository;
          await medicalDocumentNativeBridge.discard(document.id);
          if (previous === undefined)
            delete NativeModules.MedicalDocumentImportModule;
          else NativeModules.MedicalDocumentImportModule = previous;
        }
      }),
    ),
);
