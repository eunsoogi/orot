import { useCallback, useEffect, useRef, useState } from 'react';
import { medicalDocumentCatalogOwner } from '../medicalDocuments/readMedicalDocumentForDisplay';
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

type ListState =
  | { status: 'loading' | 'unavailable' }
  | { status: 'ready'; rows: readonly MedicalDocumentSourceRecord[] };

export function useImportedMedicalDocumentCatalog({
  active,
  service,
  ownership,
  openDocument,
}: {
  active?: boolean;
  service: MedicalDocumentImportService;
  ownership?: NavigationRouteOwnership;
  openDocument?: (sourceId: string, owner?: () => boolean) => void;
}) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [thumbnailScope, setThumbnailScope] =
    useState<MedicalDocumentThumbnailScope>();
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController | undefined>(undefined);
  const started = useRef<MedicalDocumentImportService | undefined>(undefined);
  const retire = useCallback(() => {
    controller.current?.abort();
    controller.current = undefined;
    started.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setThumbnailScope(undefined);
    setState({ status: 'loading' });
    setRevision(value => value + 1);
  }, [retire]);
  const { canAct, ownsData } = useRetainedRouteDataAccess(
    active === true,
    ownership,
    invalidate,
    retire,
    () => state.status !== 'loading',
    undefined,
    true,
  );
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
    if (!canAct() || state.status !== 'ready') return;
    const row = state.rows.find(record => record.id === sourceId);
    if (!row) return;
    const owner = medicalDocumentCatalogOwner(row);
    if (owner?.() === false) return;
    if (owner) openDocument?.(sourceId, owner);
    else openDocument?.(sourceId);
  }

  return {
    state,
    thumbnailScope,
    open,
    retry: invalidate,
    ready: state.status === 'ready' && ownsData(),
    canOpen: state.status === 'ready' && canAct(),
  };
}
