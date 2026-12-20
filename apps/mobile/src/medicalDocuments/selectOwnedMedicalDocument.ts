import type { RecordRepository } from '@orot/storage';
import { loadCurrentMedicalDocumentRepositoryCheck } from './readMedicalDocumentForDisplay';
import { readMedicalDocumentReconciliationIds } from './medicalDocumentReconciliationCatalog';
import {
  MedicalDocumentImportError,
  medicalDocumentFileDeletion,
  medicalDocumentNativeBridge,
  type MedicalDocumentFileDeletion,
  type StagedMedicalDocument,
} from './medicalDocumentNativeBridge';
import {
  canUseMedicalDocumentGeneration,
  currentMedicalDocumentGeneration,
  getMedicalDocumentGeneration,
  trackStagedMedicalDocument,
} from './medicalDocumentLifecycle';
import { discardOriginal } from './medicalDocumentSaveRecovery';

type Options = {
  repository: () => Promise<RecordRepository>;
  isCurrentRepository?: (repository: RecordRepository) => boolean;
  requireCanonicalOwner: boolean;
  files: MedicalDocumentFileDeletion;
  retainedConversationIds: () => Promise<readonly string[]>;
  pick?: typeof medicalDocumentNativeBridge.pick;
};

/** Operate on the same encrypted repository from reconciliation through the native receipt.
 * A settled receipt keeps that repository identity separately from the clear generation:
 * a rolled-back clear may retain a previously valid stage, never transfer it to another owner. */
export function selectOwnedMedicalDocument(options: Options) {
  const owners = new WeakMap<
    StagedMedicalDocument,
    (repository?: RecordRepository) => boolean
  >();
  return {
    owns(document: StagedMedicalDocument, candidate?: RecordRepository) {
      const owner = owners.get(document);
      // The stock service never accepts a stage without its own picker receipt.
      return owner
        ? owner(candidate)
        : !options.requireCanonicalOwner && !options.isCurrentRepository;
    },
    async select(source: 'files' | 'photos' = 'files') {
      const generation = currentMedicalDocumentGeneration();
      if (!canUseMedicalDocumentGeneration(generation))
        throw new MedicalDocumentImportError('IMPORT_FAILED');
      const repository = await options.repository();
      const checkOwner =
        options.isCurrentRepository ??
        (options.requireCanonicalOwner
          ? await loadCurrentMedicalDocumentRepositoryCheck()
          : undefined);
      const owns = (candidate?: RecordRepository) =>
        (!candidate || candidate === repository) &&
        (checkOwner
          ? checkOwner(repository) === true
          : !options.requireCanonicalOwner);
      const current = () =>
        canUseMedicalDocumentGeneration(generation) && owns();
      const requireCurrent = () => {
        if (!current()) throw new MedicalDocumentImportError('IMPORT_FAILED');
      };
      requireCurrent();
      const ids = await readMedicalDocumentReconciliationIds(repository);
      requireCurrent();
      const conversation = await options.retainedConversationIds();
      requireCurrent();
      const retained = [...new Set([...ids, ...conversation])];
      if (options.files === medicalDocumentFileDeletion) {
        await options.files.reconcile(retained, generation, current);
      } else {
        await options.files.reconcile(retained, generation);
      }
      requireCurrent();

      // The canonical bridge can retire an unexposed native file within its
      // own serializer. Injection points still keep their own picker contract.
      const document = options.pick
        ? await options.pick(source)
        : await medicalDocumentNativeBridge.pick(source, current);
      if (!document) return null;
      if (!current()) {
        // An already running clear owns tracked receipts. Otherwise release
        // only the unpublished stage, never an ID already known as saved.
        if (!options.pick) {
          await medicalDocumentNativeBridge.discard(document.id, generation);
        } else if (
          canUseMedicalDocumentGeneration(generation) &&
          getMedicalDocumentGeneration(document.id) === undefined
        ) {
          await discardOriginal(options.files, document.id);
        }
        return null;
      }
      if (options.pick) trackStagedMedicalDocument(document.id);
      owners.set(document, owns);
      return document;
    },
  };
}
