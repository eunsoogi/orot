import { reopenCatalogRow } from './retainedReportTap';
import { GeneratedReportBookmarkAction } from './GeneratedReportBookmarkAction';
import { GeneratedReportContent } from './GeneratedReportContent';
import { catalogRemovalAction } from './GeneratedReportCatalogRemoval';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRetainedReportCatalog as useCatalog } from './useRetainedReportCatalog';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { openGeneratedReportReader } from './readers';
import { catalogRowOwner } from './catalogRowOwner';
import { generatedReportCopy as copy } from './text';
import {
  GeneratedReportFrame,
  GeneratedReportDescription,
  GeneratedReportRows,
  GeneratedReportStatus,
  type GeneratedReportPagination,
} from './GeneratedReportRows';
import type {
  GeneratedReportRow,
  GeneratedReportReader,
  GeneratedReportDetail,
} from './types';
export function GeneratedReportBrowser({
  active = true,
  open = openGeneratedReportReader,
  destination = false,
  ownership,
  onOpenDestination,
}: {
  readonly active?: boolean;
  readonly open?: () => Promise<GeneratedReportReader>;
  readonly destination?: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly onOpenDestination?: (row: GeneratedReportRow) => boolean | void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState<readonly GeneratedReportRow[]>([]);
  const [selected, setSelected] = useState<GeneratedReportRow | null>(null);
  const [detail, setDetail] = useState<{
    readonly value: GeneratedReportDetail;
    readonly owner: AbortController;
    readonly generation: number;
  } | null>(null);
  const generation = useRef(0);
  const [state, setState] = useState<
    'idle' | 'loading' | 'ready' | 'failed' | 'unavailable'
  >('idle');
  const [pagination, setPagination] =
    useState<GeneratedReportPagination>('idle');
  const request = useRef<AbortController | null>(null);
  const inactiveOwner = useRef({});
  const removal = useRef<AbortController | null>(null);
  const abort = useCallback(() => {
    request.current?.abort();
    removal.current?.abort();
    request.current = null;
    setPagination(previous => (previous === 'loading' ? 'ready' : previous));
    setState(previous => (previous === 'loading' ? 'idle' : previous));
    inactiveOwner.current = {};
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setDetail(null);
    setSelected(null);
    setRows([]);
    setPagination('idle');
    setState('idle');
    setExpanded(false);
  }, [abort]);
  const catalog = useCatalog(active, ownership, invalidate, abort);
  const { admit, canAccess, ownsRoute, routeRevision } = catalog;
  const list = useCallback(
    async (append = false) => {
      if (!canAccess()) return;
      const last = append ? rows.at(-1) : undefined;
      if (append && (!last || catalogRowOwner(last)?.() === false)) return;
      request.current?.abort();
      removal.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const current = () =>
        request.current === controller &&
        !controller.signal.aborted &&
        ownsRoute() &&
        (!last || catalogRowOwner(last)?.() !== false);
      if (append) {
        setPagination('loading');
      } else {
        setExpanded(true);
        setSelected(null);
        setDetail(null);
        setPagination('idle');
        setState('loading');
      }
      try {
        const reader = await open();
        if (!current()) return;
        if (reader.catalogOwnerCurrent?.() === false)
          throw new Error('Catalog access unavailable.');
        if (!current()) return;
        const cursor = last && { createdAt: last.createdAt, key: last.key };
        const page = await (reader.catalogOwnerCurrent
          ? reader.list(cursor, current)
          : reader.list(cursor));
        if (!current()) return;
        if (!admit(reader.catalogOwnerCurrent))
          throw new Error('Catalog owner changed.');
        setRows(previous => (append ? [...previous, ...page] : page));
        setPagination(
          page.length === 20 ? 'ready' : append ? 'complete' : 'idle',
        );
        if (!append) setState('ready');
      } catch {
        if (!current()) return;
        if (append) setPagination('failed');
        else setState('failed');
      }
    },
    [admit, canAccess, open, ownsRoute, rows],
  );
  useEffect(() => {
    if (!destination || state !== 'idle' || !canAccess()) return;
    let live = true;
    Promise.resolve().then(() => {
      if (live && !request.current && canAccess()) list();
    });
    return () => {
      live = false;
    };
  }, [routeRevision, active, canAccess, destination, list, state]);
  async function read(row: GeneratedReportRow) {
    if (!renderCurrent()) return;
    const push = onOpenDestination;
    if (push) {
      if (!canAccess())
        return reopenCatalogRow(row, open, renderCurrent, push, abort);
      if (push(row) !== false) abort();
      return;
    }
    if (!canAccess()) return;
    abort();
    const controller = new AbortController();
    request.current = controller;
    const selectedGeneration = ++generation.current;
    setSelected(row);
    setDetail(null);
    setState('loading');
    try {
      const reader = await open();
      if (controller.signal.aborted || !canAccess()) return;
      const result = await reader.read(row, controller.signal, invalidate);
      if (controller.signal.aborted || !canAccess()) return;
      // The listed row's database must still own the read it opened.
      if (catalogRowOwner(row)?.() === false) return invalidate();
      setDetail(
        result
          ? { value: result, owner: controller, generation: selectedGeneration }
          : null,
      );
      setState(result ? 'ready' : 'unavailable');
    } catch {
      if (!controller.signal.aborted && canAccess()) setState('failed');
    }
  }
  if (!onOpenDestination && (!active || ownership?.isCurrent() === false))
    return null;
  const ownsRenderedReport = () =>
    Boolean(
      detail &&
      request.current === detail.owner &&
      !detail.owner.signal.aborted &&
      canAccess(),
    );
  const metadataOwner = request.current ?? inactiveOwner.current;
  const renderCurrent = () =>
    catalog.currentRoute() &&
    (request.current ?? inactiveOwner.current) === metadataOwner;
  const metadataCurrent = () => canAccess() && renderCurrent();
  const canPage = pagination === 'ready' || pagination === 'failed';
  const dropRow = (key: string) =>
    setRows(previous => previous.filter(item => item.key !== key));
  const remove =
    destination && ownership
      ? catalogRemovalAction(open, metadataCurrent, removal, dropRow)
      : undefined;
  return (
    <GeneratedReportFrame destination={destination} selected={!!selected}>
      {!destination && !expanded ? (
        <AppButton
          testID="generated-report-open"
          title={copy.open}
          onPress={() => list()}
        />
      ) : (
        <>
          {selected || !destination ? (
            <AppButton
              testID={
                selected ? 'generated-report-back' : 'generated-report-close'
              }
              title={selected ? copy.back : copy.close}
              variant="neutral"
              onPress={() => {
                if (selected) {
                  request.current?.abort();
                  setSelected(null);
                  setDetail(null);
                  setState('ready');
                } else invalidate();
              }}
            />
          ) : null}
          {selected ? (
            <AppText accessibilityRole="header">{copy[selected.kind]}</AppText>
          ) : (
            <GeneratedReportDescription destination={destination} />
          )}
          <GeneratedReportStatus
            state={state}
            retry={() => (selected ? read(selected) : list())}
          />
          {selected && detail && state === 'ready' ? (
            <>
              <GeneratedReportContent detail={detail.value} savedReader />
              {detail.value.bookmarkOriginal ? (
                <GeneratedReportBookmarkAction
                  key={detail.generation}
                  bookmark={detail.value.bookmarkOriginal}
                  current={ownsRenderedReport}
                />
              ) : null}
            </>
          ) : null}
          {!selected && state === 'ready' ? (
            <GeneratedReportRows
              rows={rows}
              pagination={pagination}
              onOpen={read}
              onRemove={remove}
              onMore={() => canPage && metadataCurrent() && list(true)}
            />
          ) : null}
        </>
      )}
    </GeneratedReportFrame>
  );
}
