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
import { DailyReportSourceSheetScope } from './DailyReportSourceSheetScope';
import type { AiFeatureServices } from './featureServices';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';

type Slot = {
  readonly controller: AbortController;
  readonly cleanup: Array<() => void>;
  readonly presented: () => void;
  readonly key: number;
  witness?: ReturnType<typeof watchSavedReportNativeProtection>;
  selected?: number;
  handingOff?: true;
};
type Panel = {
  readonly slot: Slot;
  readonly state: 'loading' | 'available' | 'unavailable' | 'closing';
  readonly groups?: DailyReportCitationPresentation;
};

/** The local report resolver is still the only issuer of a source or its list. */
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
  const routeCurrent = () =>
    AppState.currentState === 'active' &&
    route?.route?.isCurrent() === true &&
    route();
  const current = (slot: Slot) =>
    active.current === slot &&
    !slot.controller.signal.aborted &&
    routeCurrent() &&
    slot.witness?.current() === true;
  useLayoutEffect(
    () => () => retire(),
    [identity.key, runId, revision, resolve, scope, retire],
  );
  useLayoutEffect(() => {
    if (active.current && !current(active.current)) retire();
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
        if (!routeCurrent()) lost();
      }),
    );
    track(
      route?.subscribeRoot?.(visible => {
        if (!visible) lost();
      }),
    );
    const app = AppState.addEventListener('change', status => {
      if (status !== 'active') lost();
    });
    track(() => app.remove());
    track(subscribeLocalDataClear(lost));
    track(subscribeLocalSourceDeletion(lost));
    slot.witness = watchSavedReportNativeProtection(controller.signal, lost);
    if (!current(slot)) {
      lost();
      return;
    }
    // Paint the shell before starting potentially expensive local grouping.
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
      else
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
    load().catch(() => unavailable(slot));
  };
  const select = (index: number) => {
    if (!panel || panel.state !== 'available' || !current(panel.slot)) return;
    panel.slot.selected = index;
    setPanel({ slot: panel.slot, state: 'closing' });
  };
  const dismissed = (slot: Slot) => {
    if (!current(slot) || slot.handingOff) return;
    const index = slot.selected;
    if (index === undefined || !resolve) {
      retire(slot);
      return;
    }
    slot.handingOff = true;
    const failed = () => {
      if (!current(slot)) return;
      retire(slot);
      setHandoffUnavailable(true);
    };
    // Resolve the selected member after UIKit dismisses, so the handoff
    // neither reuses a list alias nor waits on a hidden reused report.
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
        if (result.status === 'stale' || result.status === 'deleted') {
          reportChanged(slot);
          return;
        }
        if (result.status === 'current' && result.sources[selectedIndex]) {
          const source = result.sources[selectedIndex]!;
          retire(slot);
          onOpen(source);
        } else failed();
      } catch {
        failed();
      }
    }
    openSelected(index);
  };
  useEffect(() => {
    if (Platform.OS !== 'ios' && panel?.state === 'closing')
      dismissed(panel.slot);
  });
  return {
    panel,
    handoffUnavailable,
    start,
    select,
    dismiss: () => retire(),
    dismissed,
    disabled: !resolve || !route?.route,
  };
}
