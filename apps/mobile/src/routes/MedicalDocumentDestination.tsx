import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { watchSavedReportNativeProtection } from '../generatedReports/savedReportNativeProtection';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { useNavigationLeaveStateRegistration } from '../navigation';
import {
  medicalDocumentImportService,
  type MedicalDocumentSourceRecord,
} from '../medicalDocuments/medicalDocumentImportService';
import { MedicalDocumentSourceLibrary } from '../medicalDocuments/MedicalDocumentSourceView';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { MedicalDocumentDetailRoute } from './MedicalDocumentDetailRoute';

type DetailProps = Parameters<typeof MedicalDocumentDetailRoute>[0];
type CatalogProps = Pick<DetailProps, 'active' | 'service' | 'ownership'> & {
  readonly openDocument?: (id: string) => void;
};

/** The catalog navigates by saved source ID, never by its title or underlying file URL. */
export function MedicalDocumentDestination({
  catalog,
  openDocument,
  ...detail
}: DetailProps &
  Pick<CatalogProps, 'openDocument'> & { readonly catalog: boolean }) {
  return catalog ? (
    <ImportedMedicalDocuments
      active={detail.active}
      service={detail.service}
      ownership={detail.ownership}
      openDocument={openDocument}
    />
  ) : (
    <MedicalDocumentDetailRoute {...detail} />
  );
}

type ListState =
  | { status: 'loading' | 'unavailable' }
  | { status: 'ready'; rows: readonly MedicalDocumentSourceRecord[] };
type Ticket = {
  owns(): boolean;
  ownsDisplay(): boolean;
  phaseEpoch: number;
  readyToOpen: boolean;
  confirm(): Promise<boolean>;
  opening: boolean;
};

function ImportedMedicalDocuments({
  active,
  service = medicalDocumentImportService,
  ownership,
  openDocument,
}: CatalogProps) {
  // This is a read-only destination. Back retires its current ticket instead
  // of waiting for a local inventory or tap-read to settle.
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [opening, setOpening] = useState(false);
  const [attempt, retry] = useState(0);
  const ticket = useRef<Ticket | null>(null);
  const live = useRef({ active, service, ownership, openDocument });
  live.current = { active, service, ownership, openDocument };
  useEffect(() => {
    let controller: AbortController | undefined;
    const routeOwned = () =>
      active === true &&
      live.current.active === true &&
      live.current.ownership === ownership &&
      live.current.service === service &&
      ownership?.isCurrent() !== false;
    const visible = () => routeOwned() && AppState.currentState === 'active';
    const retire = () => {
      controller?.abort();
      controller = undefined;
      ticket.current = null;
      setOpening(false);
      setState({ status: 'unavailable' });
    };
    const load = async () => {
      if (!visible() || controller) return;
      const owner = new AbortController();
      controller = owner;
      const owns = () =>
        visible() && controller === owner && !owner.signal.aborted;
      setState({ status: 'loading' });
      try {
        const protection = watchSavedReportNativeProtection(
          owner.signal,
          () => {
            if (controller === owner) retire();
          },
          undefined,
          // Only a fully admitted list parks. A native loss always revokes it.
          () => controller === owner && ticket.current?.ownsDisplay() === true,
        );
        if (!protection || !(await protection.confirm()) || !owns()) {
          if (controller === owner) retire();
          return;
        }
        const rows = await service.listDocuments();
        if (!owns() || !(await protection.confirm()) || !owns()) return;
        const exact = [...new Map(rows.map(row => [row.id, row])).values()];
        ticket.current = {
          owns,
          ownsDisplay: () =>
            routeOwned() && controller === owner && !owner.signal.aborted,
          confirm: protection.confirm,
          opening: false,
          phaseEpoch: 0,
          readyToOpen: true,
        };
        setState({ status: 'ready', rows: exact });
      } catch {
        if (controller === owner) retire();
      }
    };
    const reload = () => {
      retire();
      load().catch(() => undefined);
    };
    const clear = subscribeLocalDataClear(reload);
    const remove = subscribeLocalSourceDeletion(reload);
    const app = AppState.addEventListener('change', phase => {
      const settled = ticket.current;
      if (phase === 'active') {
        if (!settled) {
          load().catch(() => undefined);
        } else if (!settled.readyToOpen) {
          const epoch = settled.phaseEpoch;
          settled.confirm().then(positive => {
            if (
              positive &&
              ticket.current === settled &&
              settled.phaseEpoch === epoch &&
              settled.owns()
            )
              settled.readyToOpen = true;
          });
        }
      } else if (
        settled?.ownsDisplay() &&
        (phase === 'inactive' || phase === 'background')
      ) {
        // Keep the admitted layout under the stock inactive shield, but never
        // let a tap begun before departure complete on a later foreground.
        settled.phaseEpoch++;
        settled.readyToOpen = false;
        settled.opening = false;
        setOpening(false);
      } else {
        retire();
      }
    });
    reload();
    return () => {
      controller?.abort();
      ticket.current = null;
      app.remove();
      clear();
      remove();
    };
  }, [active, attempt, ownership, service]);

  async function open(sourceId: string) {
    const admitted = ticket.current;
    if (
      !admitted?.owns() ||
      !admitted.readyToOpen ||
      admitted.opening ||
      !live.current.openDocument ||
      state.status !== 'ready' ||
      !state.rows.some(row => row.id === sourceId)
    )
      return;
    const epoch = admitted.phaseEpoch;
    admitted.opening = true;
    setOpening(true);
    try {
      if (
        (await admitted.confirm()) &&
        ticket.current === admitted &&
        admitted.phaseEpoch === epoch &&
        admitted.owns()
      )
        live.current.openDocument?.(sourceId);
    } finally {
      if (ticket.current === admitted && admitted.phaseEpoch === epoch) {
        admitted.opening = false;
        setOpening(false);
      }
    }
  }
  const ready =
    active === true &&
    state.status === 'ready' &&
    ticket.current?.ownsDisplay();
  return (
    <AdaptiveColumns
      testID="medical-document-catalog-layout"
      active={active}
      primary={
        <MedicalDocumentSourceLibrary
          heading={t('medicalDocument.source.importedLibraryTitle')}
          documents={ready && state.status === 'ready' ? state.rows : []}
          loading={state.status === 'loading'}
          message={
            state.status === 'unavailable'
              ? t('medicalDocument.source.loadError')
              : null
          }
          openingSource={opening}
          onOpenDocument={id => {
            open(id).catch(() => undefined);
          }}
          footer={
            state.status === 'unavailable' ? (
              <AppButton
                variant="secondary"
                testID="medical-document-catalog-retry"
                title={t('appointments.retry')}
                onPress={() => retry(value => value + 1)}
              />
            ) : null
          }
        />
      }
    />
  );
}
