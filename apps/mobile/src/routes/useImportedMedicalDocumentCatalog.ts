import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { t } from '../i18n';
import {
  deleteOwnedMedicalDocument,
  type MedicalDocumentDeletionResult,
  type OwnedMedicalDocumentDeletionTarget,
} from '../medicalDocuments/medicalDocumentDeletion';
import {
  medicalDocumentCatalogClaim,
  medicalDocumentCatalogOwner,
} from '../medicalDocuments/readMedicalDocumentForDisplay';
import { medicalDocumentImportService } from '../medicalDocuments/medicalDocumentImportService';
import type {
  MedicalDocumentImportService,
  MedicalDocumentSourceRecord,
} from '../medicalDocuments/medicalDocumentImportService';
import {
  prepareMedicalDocumentThumbnailScope,
  type MedicalDocumentThumbnailScope,
} from '../medicalDocuments/medicalDocumentThumbnailOwnership';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useRetainedRouteDataAccess } from '../navigation/useRetainedRouteDataAccess';
import { subscribeRecentSourceSaved } from '../storage/recentSourceEvents';
import { confirmDialog } from '../ui/confirmDialog';
import { useStoppedDocumentDeletions } from './useStoppedDocumentDeletions';

type ListState =
  | { status: 'loading' | 'unavailable' }
  | { status: 'ready'; rows: readonly MedicalDocumentSourceRecord[] };

const noRows: readonly MedicalDocumentSourceRecord[] = [];

export function useImportedMedicalDocumentCatalog({
  active,
  service,
  ownership,
  openDocument,
  deleteDocument = deleteOwnedMedicalDocument,
}: {
  active?: boolean;
  service: MedicalDocumentImportService;
  ownership?: NavigationRouteOwnership;
  openDocument?: (sourceId: string, owner?: () => boolean) => void;
  deleteDocument?: (
    target: OwnedMedicalDocumentDeletionTarget,
  ) => Promise<MedicalDocumentDeletionResult>;
}) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [thumbnailScope, setThumbnailScope] =
    useState<MedicalDocumentThumbnailScope>();
  const [revision, setRevision] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const pendingConfirmation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const controller = useRef<AbortController | undefined>(undefined);
  const started = useRef<MedicalDocumentImportService | undefined>(undefined);
  const abortConfirmation = useCallback(() => {
    pendingConfirmation.current?.abort();
    pendingConfirmation.current = null;
  }, []);
  const retire = useCallback(() => {
    abortConfirmation();
    controller.current?.abort();
    controller.current = undefined;
    started.current = undefined;
  }, [abortConfirmation]);
  const invalidate = useCallback(() => {
    retire();
    setThumbnailScope(undefined);
    setState({ status: 'loading' });
    setRevision(value => value + 1);
  }, [retire]);
  const { actionVersion, canAct, ownsData } = useRetainedRouteDataAccess(
    active === true,
    ownership,
    invalidate,
    retire,
    () => state.status !== 'loading',
    undefined,
    true,
  );
  useStoppedDocumentDeletions(
    state.status === 'ready' ? state.rows : noRows,
    (rows, noted) =>
      setState(previous =>
        previous.status === 'ready' && previous.rows === rows
          ? { status: 'ready', rows: noted }
          : previous,
      ),
  );
  const lastActionVersion = useRef(actionVersion.current);
  if (lastActionVersion.current !== actionVersion.current) {
    // Foreground exit or route retirement advances actionVersion; abort any open prompt.
    lastActionVersion.current = actionVersion.current;
    abortConfirmation();
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abortConfirmation();
    };
  }, [abortConfirmation]);
  useEffect(() => subscribeRecentSourceSaved(invalidate), [invalidate]);
  useEffect(() => {
    if (active !== true || !ownsData() || started.current === service) return;
    retire();
    started.current = service;
    const owner = new AbortController();
    controller.current = owner;
    const current = () =>
      controller.current === owner && !owner.signal.aborted && ownsData();
    setState({ status: 'loading' });
    setThumbnailScope(undefined);
    async function load() {
      let rows: readonly MedicalDocumentSourceRecord[];
      try {
        const values = await (service === medicalDocumentImportService
          ? service.listDocuments(current)
          : service.listDocuments());
        rows = [...new Map(values.map(row => [row.id, row])).values()];
      } catch {
        if (current()) setState({ status: 'unavailable' });
        return;
      }
      if (!current()) return;
      setState({ status: 'ready', rows });
      // Thumbnail file access is independent of metadata and is attempted once
      // for this loaded list. Its completion cannot replace a newer catalog.
      if (ownership) {
        const scope = await prepareMedicalDocumentThumbnailScope(
          rows,
          current,
          () =>
            current() &&
            rows.every(row => medicalDocumentCatalogOwner(row)?.() !== false),
        );
        if (scope && current()) setThumbnailScope(scope);
      }
    }
    load().catch(() => undefined);
  }, [active, ownsData, ownership, retire, revision, service]);

  function open(sourceId: string) {
    if (deletingRef.current || !canAct() || state.status !== 'ready') return;
    const row = state.rows.find(record => record.id === sourceId);
    if (!row) return;
    const owner = medicalDocumentCatalogOwner(row);
    if (owner?.() === false) return;
    if (owner) openDocument?.(sourceId, owner);
    else openDocument?.(sourceId);
  }

  async function requestDelete(row: MedicalDocumentSourceRecord) {
    if (
      deletingRef.current ||
      pendingConfirmation.current !== null ||
      !canAct() ||
      state.status !== 'ready' ||
      !state.rows.includes(row) ||
      !row.contentHash
    ) {
      return;
    }
    const claim = medicalDocumentCatalogClaim(row);
    const owner = claim?.owner ?? medicalDocumentCatalogOwner(row);
    if (service === medicalDocumentImportService && !claim) return;
    if (owner?.() === false) return;
    const listOwner = controller.current;
    const confirmation = new AbortController();
    pendingConfirmation.current = confirmation;
    const stillSelected = () =>
      mounted.current &&
      !confirmation.signal.aborted &&
      controller.current === listOwner &&
      ownsData() &&
      owner?.() !== false;
    let approved = false;
    try {
      approved = await confirmDialog({
        title: t('medicalDocument.delete.confirm'),
        message: t('medicalDocument.delete.description'),
        cancelLabel: t('medicalDocument.delete.cancel'),
        confirmLabel: t('medicalDocument.delete.delete'),
        tone: 'destructive',
        signal: confirmation.signal,
      });
    } catch {
      approved = false;
    } finally {
      if (pendingConfirmation.current === confirmation) {
        pendingConfirmation.current = null;
      }
    }
    if (!approved || !stillSelected() || !canAct() || deletingRef.current)
      return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      const result = await deleteDocument({
        document: row,
        expectedRepository: claim?.repository,
        owns: () =>
          controller.current === listOwner && ownsData() && owner?.() !== false,
      });
      if (mounted.current && controller.current === listOwner && ownsData()) {
        setState(previous =>
          previous.status === 'ready'
            ? {
                status: 'ready',
                rows: previous.rows.filter(item => item !== row),
              }
            : previous,
        );
      }
      if (result.cleanupPending) {
        Alert.alert(
          t('medicalDocument.delete.done'),
          t('medicalDocument.delete.cleanup'),
        );
      }
    } catch {
      if (mounted.current && ownsData()) {
        Alert.alert(t('medicalDocument.delete.failed'));
      }
    } finally {
      deletingRef.current = false;
      if (mounted.current) setDeleting(false);
    }
  }

  return {
    state,
    thumbnailScope,
    open,
    deleting,
    deleteDocument: (row: MedicalDocumentSourceRecord) => {
      requestDelete(row).catch(() => undefined);
    },
    retry: invalidate,
    ready: state.status === 'ready' && ownsData(),
    canOpen: state.status === 'ready' && canAct() && !deleting,
  };
}
