import type { SourceRecord } from '@orot/domain';
import type { RecordRepository, SqlExecutor } from '@orot/storage';
import { isSourceDeletionStopped } from '../storage/stoppedSourceDeletions';
import { ownedTransactionCommit } from '../storage/guardedRecordTransaction';
import {
  MedicalDocumentImportError,
  medicalDocumentFileDeletion,
  markMedicalDocumentPersisted,
} from './medicalDocumentNativeBridge';
import type {
  MedicalDocumentFileDeletion,
  StagedMedicalDocument,
} from './medicalDocumentNativeBridge';

/** Log only a closed stage token; database errors may contain private content or paths. */
export function saveFailure(
  stage: 'open' | 'lookup' | 'transaction',
  error: unknown,
): MedicalDocumentImportError {
  console.warn('[medical-document-save]', stage, 'SAVE_FAILED');
  return new MedicalDocumentImportError('SAVE_FAILED', error);
}

/** The record that already holds this file. One whose deletion is stopped is not
 * an answer: a file saved into it would go with that deletion. */
export async function findSavedDocument(
  repository: RecordRepository,
  contentHash: StagedMedicalDocument['contentHash'],
) {
  try {
    const existing =
      await repository.sourceRecords.findByContentHash(contentHash);
    if (existing && (await isSourceDeletionStopped(repository, existing.id)))
      throw new Error('The saved document is waiting for its deletion.');
    return existing;
  } catch (error) {
    throw saveFailure('lookup', error);
  }
}

/** Authorize publication at the native settlement boundary, not when
 * the asynchronous repository callback returns. Keep failure recovery out
 * of the way once commit has been requested or its proof is unavailable. */
export function medicalDocumentSaveSettlement(ownedRequired: boolean) {
  let canRecoverDuplicate = true;
  return {
    canRecoverDuplicate: () => canRecoverDuplicate,
    seal(sql: SqlExecutor | undefined, requireOwner: () => void) {
      const commit = ownedTransactionCommit(sql);
      if (!commit && ownedRequired) {
        canRecoverDuplicate = false;
        throw new MedicalDocumentImportError('SAVE_FAILED');
      }
      return () => {
        if (commit) {
          canRecoverDuplicate = false;
          commit(requireOwner);
        } else requireOwner();
      };
    },
  };
}

/** Restores a missing retained file before removing a newly selected duplicate. */
export async function preserveDuplicateOriginal(
  files: MedicalDocumentFileDeletion,
  retainedSource: SourceRecord,
  document: StagedMedicalDocument,
  generation: number,
  requireOwner?: () => void,
): Promise<void> {
  // The hash index is shared across source kinds; only documents own these originals.
  if (retainedSource.sourceKind !== 'medical_document') {
    throw new MedicalDocumentImportError('DUPLICATE_RECOVERY_FAILED');
  }
  requireOwner?.();
  // A restored database may retain provenance after its excluded original file is absent.
  try {
    const args = [
      retainedSource.id,
      document.id,
      document.contentHash,
      generation,
    ] as const;
    if (files === medicalDocumentFileDeletion && requireOwner) {
      await files.ensureOriginal(...args, () => {
        requireOwner();
        return true;
      });
    } else {
      await files.ensureOriginal(...args);
    }
  } catch {
    requireOwner?.();
    throw new MedicalDocumentImportError('DUPLICATE_RECOVERY_FAILED');
  }
  requireOwner?.();
  if (!markMedicalDocumentPersisted(retainedSource.id, generation)) {
    throw new MedicalDocumentImportError('STALE_DOCUMENT');
  }
  if (retainedSource.id !== document.id)
    await discardOriginal(files, document.id);
}

export async function discardOriginal(
  files: MedicalDocumentFileDeletion,
  sourceId: string,
): Promise<void> {
  try {
    await files.discard(sourceId);
  } catch {
    throw new MedicalDocumentImportError('CLEANUP_FAILED');
  }
}
