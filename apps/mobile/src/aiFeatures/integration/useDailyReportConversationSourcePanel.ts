import { AppState, Platform } from 'react-native';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { DailyReportIdentity } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import { waitForSourcePresentation } from '../../ragConversation/publicSourcePresentation';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { hasAppointmentPreparationSnapshotSurface } from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { observeDailyReportSourceSheetReturn } from './dailyReportSourceSheetReturn';
import { DailyReportSourceSheetScope } from './DailyReportSourceSheetScope';
import type { AiFeatureServices } from './featureServices';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';
type Slot = {
  readonly controller: AbortController;
  readonly cleanup: Array<() => void>;
  readonly presented: () => void;
  readonly key: number;
  witness?: ReturnType<typeof watchSavedReportNativeProtection>;
  ownerCurrent?: () => boolean;
  blocked?: boolean;
  selected?: number;
  handingOff?: true;
};
type Panel = {
  readonly slot: Slot;
  readonly state: 'loading' | 'available' | 'unavailable' | 'closing';
  readonly groups?: DailyReportCitationPresentation;
  readonly blocked?: boolean;
};
export function useDailyReportConversationSourcePanel({
  identity,
  runId,
  revision,
  resolve,
  onOpen,
  onStale,
}: {
  readonly identity: DailyReportIdentity;
  readonly runId: string;
  readonly revision: number;
  readonly resolve?: AiFeatureServices['dailyReportSources'];
  readonly onOpen: (source: EvidenceReference) => void;
  readonly onStale: () => void;
}) {
  const scope = useContext(DailyReportSourceSheetScope);
  const [panel, setPanel] = useState<Panel>();
  const [handoffUnavailable, setHandoffUnavailable] = useState(false);
  const active = useRef<Slot | undefined>(undefined);
  const sequence = useRef(0);
  const retire = useCallback((slot = active.current) => {
    if (!slot || active.current !== slot) return;
    active.current = undefined;
    slot.controller.abort();
    slot.cleanup.splice(0).forEach(cleanup => cleanup());
    setPanel(view => (view?.slot === slot ? undefined : view));
  }, []);
  const route = scope?.owner;
  const ownsRoute = () => route?.route?.isCurrent() === true;
  const routeCurrent = () =>
    AppState.currentState === 'active' && ownsRoute() && route?.() === true;
  const canKeep = (slot: Slot) =>
    active.current === slot &&
    hasAppointmentPreparationSnapshotSurface &&
    ownsRoute() &&
    route?.routeOwnsDraft?.() !== false &&
    slot.ownerCurrent?.() === true &&
    slot.selected === undefined;
  const current = (slot: Slot) =>
    active.current === slot &&
    !slot.blocked &&
    routeCurrent() &&
    slot.witness?.current() === true &&
    slot.ownerCurrent?.() !== false;
  useLayoutEffect(
    () => () => retire(),
    [identity.key, runId, revision, resolve, scope, retire],
  );
  useLayoutEffect(() => {
    if (active.current && !current(active.current) && !canKeep(active.current))
      retire();
  });
  const reportChanged = (slot: Slot) => {
    if (!current(slot)) return;
    retire(slot);
    onStale();
  };
  const unavailable = (slot: Slot) => {
    if (current(slot)) setPanel({ slot, state: 'unavailable' });
  };
  const start = () => {
    if (!resolve || !scope || !routeCurrent() || active.current) return;
    setHandoffUnavailable(false);
    const controller = new AbortController();
    const { ready, shown } = waitForSourcePresentation(controller.signal, 160);
    const slot: Slot = {
      controller,
      cleanup: [],
      presented: shown,
      key: ++sequence.current,
    };
    active.current = slot;
    const lost = () => retire(slot);
    const track = (cleanup?: () => void) => {
      if (!cleanup) return;
      if (active.current === slot) slot.cleanup.push(cleanup);
      else cleanup();
    };
    track(scope.claim(lost));
    track(
      route?.route?.subscribe(() => {
        if (!routeCurrent() && !canKeep(slot)) lost();
      }),
    );
    track(
      route?.subscribeRoot?.(visible => {
        if (!visible) lost();
      }),
    );
    track(
      observeDailyReportSourceSheetReturn({
        canKeep: () => canKeep(slot),
        block: blocked => {
          slot.blocked = blocked;
          setPanel(view => (view?.slot === slot ? { ...view, blocked } : view));
        },
        retire: lost,
      }),
    );
    track(subscribeLocalDataClear(lost));
    track(subscribeLocalSourceDeletion(lost));
    slot.witness = watchSavedReportNativeProtection(
      controller.signal,
      lost,
      undefined,
      () => canKeep(slot),
    );
    if (!current(slot)) {
      lost();
      return;
    }
    setPanel({ slot, state: 'loading' });
    async function load() {
      if (
        !(await ready) ||
        !current(slot) ||
        !(await slot.witness?.confirm()) ||
        !current(slot)
      )
        return;
      const result = await resolve!(
        identity,
        runId,
        revision,
        controller.signal,
        'presentation',
      );
      if (!current(slot) || !(await slot.witness?.confirm()) || !current(slot))
        return;
      if (result.status === 'stale' || result.status === 'deleted')
        reportChanged(slot);
      else if (result.status !== 'current' || !result.sources.length)
        unavailable(slot);
      else {
        if (result.presentationOwnerCurrent?.() === false) return lost();
        slot.ownerCurrent = result.presentationOwnerCurrent;
        setPanel({
          slot,
          state: 'available',
          groups: result.presentation ?? {
            statistics: [],
            directSources: result.sources.map((_item, index) => index),
            otherSources: [],
          },
        });
      }
    }
    load().catch(() => unavailable(slot));
  };
  const select = (index: number) => {
    if (!panel || panel.state !== 'available' || !current(panel.slot)) return;
    panel.slot.selected = index;
    setPanel({ slot: panel.slot, state: 'closing' });
  };
  const dismissed = (slot: Slot) => {
    if (slot.ownerCurrent?.() === false) return retire(slot);
    if (!current(slot) || slot.handingOff) return;
    const index = slot.selected;
    if (index === undefined || !resolve) return retire(slot);
    slot.handingOff = true;
    const failed = () => {
      if (!current(slot)) return;
      retire(slot);
      setHandoffUnavailable(true);
    };
    async function openSelected(selectedIndex: number) {
      try {
        if (!(await slot.witness?.confirm()) || !current(slot)) return;
        const result = await resolve!(
          identity,
          runId,
          revision,
          slot.controller.signal,
        );
        if (
          !current(slot) ||
          !(await slot.witness?.confirm()) ||
          !current(slot)
        )
          return;
        if (result.status === 'stale' || result.status === 'deleted')
          reportChanged(slot);
        else if (result.status === 'current' && result.sources[selectedIndex]) {
          retire(slot);
          onOpen(result.sources[selectedIndex]!);
        } else failed();
      } catch {
        failed();
      } finally {
        if (slot.ownerCurrent?.() === false) retire(slot);
      }
    }
    openSelected(index);
  };
  useEffect(() => {
    if (Platform.OS !== 'ios' && panel?.state === 'closing')
      dismissed(panel.slot);
  });
  return {
    panel: panel?.slot.ownerCurrent?.() === false ? undefined : panel,
    handoffUnavailable,
    start,
    select,
    dismiss: () => retire(),
    dismissed,
    disabled: !resolve || !route?.route,
  };
}
