import {
  subscribeLocalSourceDeletion,
  subscribeLocalDataClear,
} from '../storage/localDataClearEvents';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { medicalDocumentImportService } from './medicalDocumentImportService';
import type {
  MedicalDocumentImportService,
  MedicalDocumentSourceRecord,
  SavedMedicalDocument,
} from './medicalDocumentImportService';
import { medicalDocumentImportErrorMessage as errorMessage } from './medicalDocumentImportErrorMessage';
import type { StagedMedicalDocument } from './medicalDocumentNativeBridge';

type ImportActivity = 'selecting' | 'saving' | 'discarding' | 'deleting' | null;

/** Owns the staged import and prevents navigation until the user saves or discards it. */
export function useMedicalDocumentImport(
  service: MedicalDocumentImportService = medicalDocumentImportService,
  listSavedBeforeOpening = true,
) {
  const [stage, setStage] = useState<{
    document: StagedMedicalDocument;
    owner: symbol;
  } | null>(null);
  const stageOwner = useRef<symbol | null>(null);
  const stagedDocument = stage?.document ?? null;
  const [activity, setActivity] = useState<ImportActivity>(null);
  const operationInProgress = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const [savedDocuments, setSavedDocuments] = useState<
    MedicalDocumentSourceRecord[]
  >([]);
  const [savedDocumentsState, setSavedDocumentsState] = useState<
    'loading' | 'ready' | 'failed'
  >('loading');
  // Keep list-read failures separate from opening one source, so a detail error cannot hide the feed.
  const [savedDocumentsError, setSavedDocumentsError] = useState<string | null>(
    null,
  );
  const [sourceDetail, setSourceDetail] = useState<SavedMedicalDocument | null>(
    null,
  );
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceMessage, setSourceMessage] = useState<string | null>(null);
  const listGeneration = useRef(0);
  const sourceGeneration = useRef(0);
  const reviewGeneration = useRef(0);

  const loadSavedDocuments = useCallback(async () => {
    if (!listSavedBeforeOpening) return;
    const generation = ++listGeneration.current;
    setSavedDocumentsState('loading');
    setSavedDocumentsError(null);
    try {
      const documents = await service.listDocuments();
      // A retry or a post-save read may finish before a superseded request.
      if (generation !== listGeneration.current) return;
      setSavedDocuments(documents);
      setSavedDocumentsState('ready');
    } catch {
      if (generation !== listGeneration.current) return;
      setSavedDocumentsState('failed');
      setSavedDocumentsError(t('medicalDocument.source.loadError'));
    }
  }, [listSavedBeforeOpening, service]);

  useEffect(() => {
    loadSavedDocuments().catch(() => undefined);
    return () => {
      listGeneration.current += 1;
    };
  }, [loadSavedDocuments]);

  useEffect(() => {
    // Drop visible/cached excerpts at invalidation, before asynchronous file cleanup.
    const invalidate = () => {
      sourceGeneration.current += 1;
      setSourceDetail(null);
      setSavedDocuments([]);
      setSourceLoading(false);
      loadSavedDocuments().catch(() => undefined);
    };
    const stopSource = subscribeLocalSourceDeletion(invalidate);
    const stopAll = subscribeLocalDataClear(() => {
      // Only a committed full clear retires the staged review. A rollback or
      // removal of an unrelated source must leave the unsaved input in place.
      reviewGeneration.current += 1;
      stageOwner.current = null;
      setStage(null);
      setMessage(null);
      invalidate();
    });
    return () => {
      sourceGeneration.current += 1;
      reviewGeneration.current += 1;
      stageOwner.current = null;
      stopSource();
      stopAll();
    };
  }, [loadSavedDocuments]);

  useNavigationLeaveStateRegistration({
    canLeave: activity === null && stagedDocument === null,
    hasUnsavedChanges: stagedDocument !== null,
    isRecording: false,
    hasOngoingOperation: activity !== null,
    revision: stagedDocument === null ? 0 : 1,
    inputRevision: stagedDocument === null ? 0 : 1,
  });

  async function selectMedicalDocument(source: 'files' | 'photos' = 'files') {
    if (
      activity !== null ||
      stageOwner.current !== null ||
      operationInProgress.current
    )
      return;
    operationInProgress.current = true;
    setMessage(null);
    setActivity('selecting');
    const generation = reviewGeneration.current;
    try {
      const selected = await service.selectDocument(source);
      if (!selected || generation !== reviewGeneration.current) return false;
      const owner = Symbol('medical-document-stage');
      stageOwner.current = owner;
      setStage({ document: selected, owner });
    } catch (error) {
      if (generation === reviewGeneration.current)
        setMessage(errorMessage(error));
    } finally {
      operationInProgress.current = false;
      setActivity(null);
    }
  }

  async function saveMedicalDocument() {
    if (
      !stage ||
      stageOwner.current !== stage.owner ||
      activity !== null ||
      operationInProgress.current
    )
      return;
    // Reserve synchronously so Save and Cancel cannot race before React renders busy state.
    operationInProgress.current = true;
    setMessage(null);
    setActivity('saving');
    const generation = reviewGeneration.current;
    try {
      const result = await service.saveDocument(stage.document);
      if (generation !== reviewGeneration.current) return;
      stageOwner.current = null;
      setStage(null);
      setMessage(
        result === 'duplicate'
          ? t('medicalDocument.review.duplicate')
          : t('medicalDocument.review.saved'),
      );
      await loadSavedDocuments();
      return result;
    } catch (error) {
      if (generation === reviewGeneration.current)
        setMessage(errorMessage(error));
    } finally {
      operationInProgress.current = false;
      setActivity(null);
    }
  }

  async function discardMedicalDocument() {
    if (
      !stage ||
      stageOwner.current !== stage.owner ||
      activity !== null ||
      operationInProgress.current
    )
      return;
    operationInProgress.current = true;
    setActivity('discarding');
    setMessage(null);
    try {
      await service.discardDocument(stage.document);
      if (stageOwner.current !== stage.owner) return;
      stageOwner.current = null;
      setStage(null);
      return true;
    } catch (error) {
      if (stageOwner.current === stage.owner) setMessage(errorMessage(error));
    } finally {
      operationInProgress.current = false;
      setActivity(null);
    }
  }

  async function openSavedDocument(sourceId: string) {
    if (operationInProgress.current) return;
    const generation = ++sourceGeneration.current;
    setSourceLoading(true);
    setSourceMessage(null);
    try {
      const document = await service.getDocument(sourceId);
      if (generation !== sourceGeneration.current) return;
      if (!document) {
        setSourceMessage(t('medicalDocument.source.notFound'));
        return;
      }
      setSourceDetail(document);
    } catch {
      if (generation === sourceGeneration.current)
        setSourceMessage(t('medicalDocument.source.loadError'));
    } finally {
      if (generation === sourceGeneration.current) setSourceLoading(false);
    }
  }

  function closeSavedDocument() {
    sourceGeneration.current += 1;
    setSourceLoading(false);
    setSourceDetail(null);
    setSourceMessage(null);
  }

  return {
    setDeletionBusy: (busy: boolean) => {
      operationInProgress.current = busy;
      setActivity(busy ? 'deleting' : null);
    },
    closeSavedDocument,
    activity,
    discardMedicalDocument,
    message,
    openSavedDocument,
    reloadSavedDocuments: loadSavedDocuments,
    saveMedicalDocument,
    selectMedicalDocument,
    savedDocuments,
    savedDocumentsState,
    savedDocumentsError,
    sourceDetail,
    sourceLoading,
    sourceMessage,
    stagedDocument,
  };
}
