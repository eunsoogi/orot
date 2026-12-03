import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { watchSavedReportNativeProtection } from '../generatedReports/savedReportNativeProtection';
import type {
  MedicalDocumentImportService,
  MedicalDocumentSourceRecord,
} from '../medicalDocuments/medicalDocumentImportService';
import {
  prepareMedicalDocumentThumbnailScope,
  type MedicalDocumentThumbnailScope,
} from '../medicalDocuments/medicalDocumentThumbnailOwnership';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

type ListState =
  | { status: 'loading' | 'unavailable' }
  | { status: 'ready'; rows: readonly MedicalDocumentSourceRecord[] };
type Ticket = {
  owns(): boolean;
  ownsCatalog(): boolean;
  readyToOpen: boolean;
  phaseEpoch: number;
  confirm(): Promise<boolean>;
  opening: boolean;
  rows: readonly MedicalDocumentSourceRecord[];
};

/** Logical owner admission and native focus can arrive in either order after
 * Back. Retain only the same mounted catalog's proved rows, not old tap work. */
export function useImportedMedicalDocumentCatalog(input: {
  active?: boolean;
  service: MedicalDocumentImportService;
  ownership?: NavigationRouteOwnership;
  openDocument?: (sourceId: string) => void;
}) {
  const { active, service, ownership } = input;
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [opening, setOpening] = useState(false);
  const [canOpen, setCanOpen] = useState(false);
  const [thumbnailScope, setThumbnailScope] =
    useState<MedicalDocumentThumbnailScope>();
  const [attempt, setAttempt] = useState(0);
  const ticket = useRef<Ticket | null>(null);
  const focusChanged = useRef<(() => void) | undefined>(undefined);
  const live = useRef(input);
  live.current = input;
  useLayoutEffect(() => {
    let controller: AbortController | undefined;
    let wasRouteOwned = false;
    const sameCatalog = () =>
      live.current.ownership === ownership && live.current.service === service;
    const routeOwned = () =>
      sameCatalog() &&
      live.current.active === true &&
      ownership?.isCurrent() !== false;
    const visible = () => routeOwned() && AppState.currentState === 'active';
    const reset = (status: 'loading' | 'unavailable') => {
      controller?.abort();
      controller = undefined;
      ticket.current = null;
      setCanOpen(false);
      setOpening(false);
      setThumbnailScope(undefined);
      setState({ status });
    };
    const prepareThumbnails = async (settled: Ticket) => {
      if (!ownership) return;
      const epoch = settled.phaseEpoch;
      const current = () =>
        ticket.current === settled &&
        settled.owns() &&
        settled.readyToOpen &&
        settled.phaseEpoch === epoch;
      const scope = await prepareMedicalDocumentThumbnailScope(
        settled.rows,
        current,
        () =>
          ticket.current === settled && settled.ownsCatalog() && routeOwned(),
      );
      if (scope && current())
        setThumbnailScope(previous =>
          previous?.protectionGeneration === scope.protectionGeneration
            ? previous
            : scope,
        );
    };
    async function load() {
      if (!visible() || controller) return;
      const owner = new AbortController();
      controller = owner;
      const ownsCatalog = () =>
        sameCatalog() && controller === owner && !owner.signal.aborted;
      const owns = () => ownsCatalog() && visible();
      setState({ status: 'loading' });
      try {
        const protection = watchSavedReportNativeProtection(
          owner.signal,
          () => {
            if (ownsCatalog()) reset('unavailable');
          },
          undefined,
          () => ownsCatalog() && ticket.current?.ownsCatalog() === true,
        );
        if (!protection || !(await protection.confirm())) {
          if (owns()) reset('unavailable');
          return;
        }
        if (!owns()) return;
        const rows = await service.listDocuments();
        if (!owns() || !(await protection.confirm()) || !owns()) return;
        const exact = [...new Map(rows.map(row => [row.id, row])).values()];
        ticket.current = {
          owns,
          ownsCatalog,
          confirm: protection.confirm,
          opening: false,
          phaseEpoch: 0,
          readyToOpen: true,
          rows: exact,
        };
        setState({ status: 'ready', rows: exact });
        setCanOpen(true);
        prepareThumbnails(ticket.current).catch(() => undefined);
      } catch {
        if (owns()) reset('unavailable');
      }
    }
    const suspend = (settled: Ticket, keepThumbnail = false) => {
      settled.phaseEpoch++;
      if (!keepThumbnail) setThumbnailScope(undefined);
      settled.readyToOpen = false;
      settled.opening = false;
      setCanOpen(false);
      setOpening(false);
    };
    const reprove = async (settled: Ticket) => {
      const epoch = settled.phaseEpoch;
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable || native.currentPhase?.() !== 'active')
        return;
      const available = await native.protectedDataAvailable();
      if (
        ticket.current !== settled ||
        settled.phaseEpoch !== epoch ||
        !settled.owns() ||
        native.currentPhase?.() !== 'active'
      )
        return;
      if (available === false) reset('unavailable');
      if (available !== true) return;
      settled.readyToOpen = true;
      setCanOpen(true);
      await prepareThumbnails(settled);
    };
    const reenter = () => {
      if (!visible()) return;
      const settled = ticket.current;
      if (!settled) load().catch(() => undefined);
      else if (!settled.readyToOpen) reprove(settled).catch(() => undefined);
    };
    const reconcile = () => {
      const current = routeOwned();
      if (wasRouteOwned === current) return;
      wasRouteOwned = current;
      if (current) {
        reenter();
      } else if (ticket.current) {
        suspend(ticket.current);
      } else if (controller) {
        reset('loading');
      }
    };
    const reload = () => {
      // A deleted source cannot resurrect from a previously parked snapshot.
      reset('loading');
      reenter();
    };
    const clear = subscribeLocalDataClear(reload);
    const remove = subscribeLocalSourceDeletion(reload);
    const route = ownership?.subscribe(reconcile);
    const app = AppState.addEventListener('change', phase => {
      if (phase === 'active') {
        reenter();
      } else if (phase === 'inactive' || phase === 'background') {
        if (ticket.current) suspend(ticket.current, true);
        else if (controller) reset('loading');
      } else {
        reset('unavailable');
      }
    });
    focusChanged.current = reconcile;
    reset('loading');
    reconcile();
    return () => {
      controller?.abort();
      ticket.current = null;
      focusChanged.current = undefined;
      app.remove();
      route?.();
      clear();
      remove();
    };
  }, [attempt, ownership, service]);
  useLayoutEffect(() => focusChanged.current?.(), [active]);

  async function open(sourceId: string) {
    const admitted = ticket.current;
    if (
      !admitted?.owns() ||
      !admitted.readyToOpen ||
      admitted.opening ||
      !live.current.openDocument ||
      !admitted.rows.some(row => row.id === sourceId)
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

  return {
    state,
    opening,
    thumbnailScope,
    open,
    retry: () => setAttempt(value => value + 1),
    ready: ticket.current?.ownsCatalog() === true,
    canOpen: canOpen && ticket.current?.owns() === true,
  };
}
