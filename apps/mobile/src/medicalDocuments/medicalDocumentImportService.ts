import {
  readMedicalDocumentCatalog,
  readMedicalDocumentForDisplay,
} from './readMedicalDocumentForDisplay';
import { readRetainedConversationDocumentSourceIds } from './medicalDocumentReconciliationCatalog';
import { selectOwnedMedicalDocument } from './selectOwnedMedicalDocument';
import { finishStoppedDeletions } from '../memory/finishStoppedDeletions';
import { notifyRecentSourceSaved } from '../storage/recentSourceEvents';
import type { EvidenceSpan, SourceRecord } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import {
  MedicalDocumentImportError,
  medicalDocumentFileDeletion,
  markMedicalDocumentPersisted,
} from './medicalDocumentNativeBridge';
import type {
  MedicalDocumentFileDeletion,
  StagedMedicalDocument,
  medicalDocumentNativeBridge,
} from './medicalDocumentNativeBridge';
import {
  canUseMedicalDocumentGeneration,
  getMedicalDocumentGeneration,
} from './medicalDocumentLifecycle';
import {
  makeMedicalDocumentEvidenceSpans,
  makeMedicalDocumentSourceRecord,
} from './medicalDocumentImportRecords';
import {
  discardOriginal,
  findSavedDocument,
  medicalDocumentSaveSettlement,
  preserveDuplicateOriginal,
  saveFailure,
} from './medicalDocumentSaveRecovery';

export type MedicalDocumentSaveResult = 'saved' | 'duplicate';
export type MedicalDocumentSourceRecord = Extract<
  SourceRecord,
  { sourceKind: 'medical_document' }
>;

export interface SavedMedicalDocument extends MedicalDocumentSourceRecord {
  readonly evidenceSpans: readonly EvidenceSpan[];
}

export interface MedicalDocumentImportService {
  listDocuments(
    selected?: () => boolean,
  ): Promise<MedicalDocumentSourceRecord[]>;
  getDocument(
    sourceId: string,
    selected?: () => boolean,
  ): Promise<SavedMedicalDocument | null>;
  selectDocument(
    source?: 'files' | 'photos',
  ): Promise<StagedMedicalDocument | null>;
  saveDocument(
    document: StagedMedicalDocument,
  ): Promise<MedicalDocumentSaveResult>;
  discardDocument(document: StagedMedicalDocument): Promise<void>;
}

export interface MedicalDocumentImportDependencies {
  isCurrentRepository?: (records: RecordRepository) => boolean;
  readonly loadRepository?: () => Promise<RecordRepository>;
  readonly retainedConversationSourceIds?: () => Promise<readonly string[]>;
  readonly fileDeletion?: MedicalDocumentFileDeletion;
  readonly pick?: typeof medicalDocumentNativeBridge.pick;
  readonly now?: () => string;
  readonly finishStopped?: () => Promise<void>;
}

async function loadRepository(): Promise<RecordRepository> {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  return openLocalStorage();
}

/** Commits source and excerpt rows together, while native cleanup owns any uncommitted original. */
export function createMedicalDocumentImportService(
  dependencies: MedicalDocumentImportDependencies = {},
): MedicalDocumentImportService {
  const getRepository = dependencies.loadRepository ?? loadRepository;
  const files = dependencies.fileDeletion ?? medicalDocumentFileDeletion;
  const finishStopped =
    dependencies.finishStopped ??
    (dependencies.loadRepository ? async () => {} : finishStoppedDeletions);
  const getTimestamp = dependencies.now ?? (() => new Date().toISOString());
  const ownedSelection = selectOwnedMedicalDocument({
    repository: getRepository,
    isCurrentRepository: dependencies.isCurrentRepository,
    requireCanonicalOwner: !dependencies.loadRepository,
    files,
    retainedConversationIds:
      dependencies.retainedConversationSourceIds ??
      readRetainedConversationDocumentSourceIds,
    pick: dependencies.pick,
  });
  // Only a transaction attempt or an already-persisted identity can make cancellation ambiguous.
  const possiblyCommitted = new Set<string>();

  return {
    listDocuments: async selected => {
      await finishStopped();
      return readMedicalDocumentCatalog(
        getRepository,
        selected,
        dependencies.isCurrentRepository,
        !dependencies.loadRepository,
      );
    },
    getDocument: (sourceId, selected) =>
      readMedicalDocumentForDisplay(
        getRepository,
        sourceId,
        selected,
        dependencies.isCurrentRepository,
      ),
    async selectDocument(source) {
      await finishStopped();
      return ownedSelection.select(source);
    },
    async saveDocument(document) {
      // First, because a deletion starts a new generation.
      await finishStopped();
      // A retired picker ID has no current generation and cannot be saved again.
      const generation = getMedicalDocumentGeneration(document.id);
      if (generation === undefined)
        throw new MedicalDocumentImportError('STALE_DOCUMENT');
      // Check the originating repository, not just the currently open store.
      const requireOwner = (repository?: RecordRepository) => {
        if (
          !canUseMedicalDocumentGeneration(generation) ||
          !ownedSelection.owns(document, repository)
        )
          throw new MedicalDocumentImportError('STALE_DOCUMENT');
      };
      requireOwner();
      let repository: RecordRepository;
      try {
        repository = await getRepository();
      } catch (error) {
        throw saveFailure('open', error);
      }
      requireOwner(repository);
      const { contentHash } = document;
      const existing = await findSavedDocument(repository, contentHash);
      requireOwner(repository);
      if (existing) {
        if (existing.id === document.id) possiblyCommitted.add(document.id);
        await preserveDuplicateOriginal(
          files,
          existing,
          document,
          generation,
          () => requireOwner(repository),
        );
        return 'duplicate';
      }

      const timestamp = getTimestamp();
      const source = makeMedicalDocumentSourceRecord(document, timestamp);
      const spans = makeMedicalDocumentEvidenceSpans(document, timestamp);
      if (spans.length === 0) {
        throw new MedicalDocumentImportError('EMPTY_DOCUMENT');
      }

      const settlement = medicalDocumentSaveSettlement(
        !dependencies.loadRepository,
      );
      try {
        possiblyCommitted.add(document.id);
        await repository.transaction(async (writer, sql) => {
          const requireCurrentOwner = () => requireOwner(repository);
          requireCurrentOwner();
          const seal = settlement.seal(sql, requireCurrentOwner);
          if (await writer.get('source_record', document.id)) {
            throw new Error('The document source identifier already exists.');
          }
          requireOwner(repository);
          await writer.put('source_record', source);
          for (const span of spans) await writer.put('evidence_span', span);
          seal();
        });
        requireOwner(repository);
        if (!markMedicalDocumentPersisted(document.id, generation)) {
          throw new MedicalDocumentImportError('STALE_DOCUMENT');
        }
        notifyRecentSourceSaved();
        return 'saved';
      } catch (error) {
        if (
          error instanceof MedicalDocumentImportError &&
          error.code === 'STALE_DOCUMENT'
        ) {
          throw error;
        }
        requireOwner(repository);
        if (!settlement.canRecoverDuplicate())
          throw saveFailure('transaction', error);
        let duplicate: SourceRecord | null;
        try {
          duplicate = await repository.sourceRecords.findByContentHash(
            document.contentHash,
          );
        } catch {
          throw saveFailure('transaction', error);
        }
        requireOwner(repository);
        if (duplicate) {
          if (duplicate.id !== document.id)
            possiblyCommitted.delete(document.id);
          await preserveDuplicateOriginal(
            files,
            duplicate,
            document,
            generation,
            () => requireOwner(repository),
          );
          return 'duplicate';
        }
        possiblyCommitted.delete(document.id);
        // Keep the staged original available so the review can retry or cancel this save.
        throw saveFailure('transaction', error);
      }
    },
    async discardDocument(document) {
      // A commit may have succeeded before lifecycle invalidation; never delete its original.
      if (possiblyCommitted.has(document.id)) {
        let saved: SourceRecord | null;
        try {
          const repository = await getRepository();
          if (!ownedSelection.owns(document, repository))
            throw new MedicalDocumentImportError('CLEANUP_FAILED');
          saved = await repository.sourceRecords.get(document.id);
          if (!ownedSelection.owns(document, repository))
            throw new MedicalDocumentImportError('CLEANUP_FAILED');
        } catch {
          throw new MedicalDocumentImportError('CLEANUP_FAILED');
        }
        if (saved) return;
      }
      await discardOriginal(files, document.id);
      possiblyCommitted.delete(document.id);
    },
  };
}

export const medicalDocumentImportService =
  createMedicalDocumentImportService();
