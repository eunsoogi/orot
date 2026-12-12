import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import {
  supportsDailyReportSceneProof,
  type ConfirmDailyReportScene,
} from './dailyReportSceneAdmission';
import type {
  NavigationController,
  NavigationRoute,
} from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  createOverviewDailyPublication,
  type OverviewDailyPublication,
  type SavedOverviewDailyReport,
  type OpenDailyReportDetail,
} from './overviewDailyPublication';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { retainDailyReportPublication } from './retainDailyReportPublication';

type Route = NavigationRoute<AppNavigationRoute>;
type Slot = {
  readonly lease: NonNullable<
    ReturnType<typeof retainDailyReportPublication<AppNavigationRoute>>
  >;
  readonly publication: OverviewDailyPublication;
  readonly confirmProtection: ConfirmDailyReportScene;
  readonly sessionId: number;
  readonly openHistory: () => void;
  readonly sessionCurrent: () => boolean;
};
/** Per App controller. Route serial strings cannot claim another App's saved body. */
export function createDailyShellRegistration(
  controller: NavigationController<AppNavigationRoute>,
) {
  // Only hosts supplying the existing protected scene observer can replace
  // the legacy modal. No native registration is minted from a JS route key.
  if (!supportsDailyReportSceneProof()) return undefined;
  const slots = new WeakMap<Route, Slot>();
  const historySlots = new WeakMap<Route, () => Route | null>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const get = (route: Route) => slots.get(route);
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get,
    subscribe,
    ownsHistoryCover([origin, detail, history]: readonly Route[]) {
      return Boolean(
        origin &&
        detail &&
        history &&
        slots.get(detail)?.lease.ownsHistoryCover(origin, history),
      );
    },
    pushHistorySource: (history: Route) => historySlots.get(history)?.(),
    async open(
      origin: Route,
      publication: OverviewDailyPublication,
      expected: SavedOverviewDailyReport,
      store: ConversationSessions,
      current: () => boolean,
    ): ReturnType<OpenDailyReportDetail> {
      if (origin.name !== 'root' || !current()) return 'stale';
      if (!supportsDailyReportSceneProof()) return 'stale';
      const shown = publication.current();
      if (shown?.report !== expected) return 'stale';
      const { runId, revision } = expected.value;
      const key = expected.value.context.identity.key;
      const expectedStillVisible = () => {
        const latest = publication.current();
        return (
          latest === shown &&
          latest?.report === expected &&
          latest.report.value.runId === runId &&
          latest.report.value.revision === revision &&
          latest.report.value.context.identity.key === key
        );
      };
      const sessionId = store.getSnapshot().activeId;
      let live = true;
      let adopted = false;
      let revoke: (() => void) | undefined;
      const stopSession = store.subscribe(() => {
        if (store.getSnapshot().activeId !== sessionId) {
          live = false;
          revoke?.();
        }
      });
      const sessionCurrent = () =>
        live && store.getSnapshot().activeId === sessionId;
      const before = () =>
        AppState.currentState === 'active' &&
        current() &&
        sessionCurrent() &&
        expectedStillVisible() &&
        controller.getSnapshot().currentRoute === origin &&
        !controller.getSnapshot().isTransitioning;
      try {
        if (!before()) return 'stale';
        const phase = new AbortController();
        const sync = () => {
          if (!before()) phase.abort();
        };
        const stopRoute = controller.subscribe(sync);
        const stopPhase = AppState.addEventListener('change', sync);
        const confirmed = await shown
          .confirm(phase.signal, before)
          .catch(() => false)
          .finally(() => {
            stopRoute();
            stopPhase.remove();
          });
        if (!before()) return 'stale';
        if (!confirmed) return 'stale';
        const provisional: { cleanup?: () => void } = {};
        const destination = controller.pushOwned(
          origin.key,
          'overview-daily-summary',
          (detail, proposed) => {
            if (!before()) return false;
            let preparing = true;
            const lease = retainDailyReportPublication({
              navigation: {
                getSnapshot: () =>
                  preparing ? proposed : controller.getSnapshot(),
                subscribe: controller.subscribe,
              },
              origin,
              detail,
              initial: shown.report,
              published: () => publication.current()?.report,
            });
            preparing = false;
            if (!lease || !before()) {
              lease?.retire();
              return false;
            }
            const slot = {
              lease,
              publication,
              confirmProtection: shown.confirm,
              sessionId,
              sessionCurrent,
              openHistory() {
                if (AppState.currentState === 'active' && sessionCurrent()) {
                  controller.pushOwned(
                    detail.key,
                    'conversation-history',
                    history => {
                      if (!lease.prepareHistory(history)) return false;
                      historySlots.set(history, () =>
                        AppState.currentState === 'active' && sessionCurrent()
                          ? (controller.pushOwned(
                              history.key,
                              'source-detail',
                              child =>
                                lease.prepareHistorySource(history, child),
                            )?.route ?? null)
                          : null,
                      );
                      return true;
                    },
                  );
                }
              },
            };
            const epoch = publication.epoch();
            const stopPublication = publication.subscribe(() => {
              if (publication.epoch() !== epoch || !publication.current())
                lease.retire();
            });
            const cleanup = () => {
              stopRemoval();
              stopPublication();
              stopSession();
              lease.retire();
              slots.delete(detail);
              notify();
            };
            const stopRemoval = controller.subscribe(() => {
              if (!controller.getSnapshot().routes.includes(detail)) cleanup();
            });
            provisional.cleanup = cleanup;
            revoke = lease.retire;
            slots.set(detail, slot);
            return true;
          },
        );
        if (!destination) {
          provisional.cleanup?.();
          return 'stale';
        }
        adopted = true;
        notify();
        return 'opened';
      } finally {
        if (!adopted) stopSession();
      }
    },
  };
}

type Registry = ReturnType<typeof createDailyShellRegistration>;
export const DailyShellOrigin = createContext<Route | undefined>(undefined);
export const DailyShellRegistration = createContext<Registry | undefined>(
  undefined,
);
const noSubscription = () => () => {};
export function useDailyShellRoute(route: Route) {
  const registry = useContext(DailyShellRegistration);
  const dailyDetail = useSyncExternalStore(
    registry?.subscribe ?? noSubscription,
    () => registry?.get(route),
  );
  const pushHistorySource = useCallback(
    () => registry?.pushHistorySource(route),
    [registry, route],
  );
  return { dailyDetail, pushHistorySource };
}
export function useOverviewDailyShell(store: ConversationSessions) {
  const origin = useContext(DailyShellOrigin);
  const registry = useContext(DailyShellRegistration);
  const detailPublication = useMemo(
    () => (registry && origin ? createOverviewDailyPublication() : undefined),
    [origin, registry],
  );
  return {
    detailPublication,
    openDetail:
      registry && origin && detailPublication
        ? (expected: SavedOverviewDailyReport, current: () => boolean) =>
            registry.open(origin, detailPublication, expected, store, current)
        : undefined,
  };
}
