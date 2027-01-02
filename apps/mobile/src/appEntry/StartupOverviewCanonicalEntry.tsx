import { ColdOverviewMountMarker } from './ColdOverviewMountMarker';
import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import {
  expireColdOverviewSplash,
  finishColdOverview,
  markColdOverview,
} from './coldOverviewTrace';
import {
  StartupOverviewSelectedReportPreparation,
  type StartupOverviewReportOwner,
} from '../routes/overview/StartupOverviewReportPreparation';
import {
  AppRuntimeActivation,
  StartupSceneCovered,
} from './AppRuntimeActivation';
import { collectStartupOverviewReceipts } from './collectStartupOverviewReceipts';
import { StartupLoadingScreen } from './StartupLoadingScreen';
import { StartupRecoveryScreen } from './StartupRecoveryScreen';
import { t } from '../i18n';
import { StartupOverviewViewReceipts } from './StartupOverviewViewReceipts';
import {
  createStartupOverviewSettlement,
  useStartupOverviewSplash,
} from './startupOverviewSettlement';

export type StartupOverviewEntryState =
  'arbitrating' | 'overview' | 'explicit' | 'failed';
type Lease = ReturnType<
  ReturnType<typeof createStartupOverviewSettlement>['claim']
>;

// Upper bound for the first-display splash when no receipt ever settles. The
// scene then shows as rendered; elapsed time never approves readiness or
// activates the unrelated startup runtime.
export const startupSplashCeilingMs = 10_000;

type Source = 'url' | 'reply' | 'reminders';
type Result = 'settled' | 'unavailable';

export const StartupInitialEntry = createContext<
  | {
      classify(source: Source, result: Result): void;
      explicit(): void;
      subscribeRetry(listener: () => void): () => void;
    }
  | undefined
>(undefined);

/** All evidence comes from the existing canonical inbox workers, never from a
 * second peek/consume or from elapsed time. Explicit navigation wins.
 * On an ordinary launch the startup splash stays over the mounted route tree
 * until the first stock Overview commits its required and selected groups
 * (ready, verified empty or unavailable). This is a one-time first-display
 * hold: the settlement is terminal, so ordinary returns never show it again
 * or revalidate anything. A deep link bypasses it, a genuine entry failure
 * offers Retry instead, and the ceiling keeps a silent startup from holding
 * it forever. A failure is offered only before the scene was shown; after
 * the ceiling lifts the splash, a later lane result never covers the scene.
 * Unrelated startup workers wait for the settled first Overview
 * through AppRuntimeActivation. */
export function StartupOverviewCanonicalEntry({
  reportOwner,
  children,
}: {
  reportOwner: StartupOverviewReportOwner;
  children: ReactNode;
}) {
  const [source, setSource] = useState<Partial<Record<Source, Result>>>({});
  const [explicit, setExplicit] = useState(false);
  const [retryListeners] = useState(() => new Set<() => void>());
  const actor = useMemo(
    () => ({
      classify(lane: Source, result: Result) {
        setSource(current =>
          current[lane] === result ? current : { ...current, [lane]: result },
        );
      },
      explicit() {
        setExplicit(true);
      },
      subscribeRetry(listener: () => void) {
        retryListeners.add(listener);
        return () => {
          retryListeners.delete(listener);
        };
      },
    }),
    [retryListeners],
  );
  const retry = useCallback(() => {
    setSource({});
    retryListeners.forEach(listener => listener());
  }, [retryListeners]);
  const lanes = [source.url, source.reply, source.reminders];
  const entry: StartupOverviewEntryState = explicit
    ? 'explicit'
    : lanes.includes('unavailable')
      ? 'failed'
      : lanes.every(result => result === 'settled')
        ? 'overview'
        : 'arbitrating';
  const [coordinator] = useState(createStartupOverviewSettlement);
  const lease = useRef<Lease>(undefined);
  const latestEntry = useRef<StartupOverviewEntryState>('arbitrating');
  const [scope] = useState(() =>
    collectStartupOverviewReceipts(frame => {
      if (latestEntry.current === 'overview') lease.current?.commit(frame);
    }),
  );
  useLayoutEffect(() => {
    latestEntry.current = entry;
    if (entry === 'explicit') {
      finishColdOverview('bypassed');
      coordinator.bypass();
      return;
    }
    if (entry !== 'overview') return;
    markColdOverview('entry', 'admission', 'completed');
    const claimed = coordinator.claim();
    lease.current = claimed;
    // Children may have laid out while the initial route was being classified.
    scope.flush();
    return () => {
      claimed?.retire();
      if (lease.current === claimed) lease.current = undefined;
    };
  }, [coordinator, entry, scope]);
  const settling = useStartupOverviewSplash(coordinator, false);
  const [attempt, setAttempt] = useState(0);
  const active = !settling;
  useLayoutEffect(() => {
    if (active) {
      scope.freezeSelection();
      finishColdOverview('completed');
    }
  }, [active, scope]);
  // Once the ceiling has lifted the splash, the user has been shown the
  // retained scene (for example after a background launch, where no lane can
  // report until the app is active). A lane that reports unavailable later
  // belongs to an ordinary lifecycle wake: its durable inbox keeps the entry
  // for the next wake, so a recovery notice must not cover the shown scene.
  const [expired, setExpired] = useState(false);
  const failed = entry === 'failed' && settling && !expired;
  useLayoutEffect(() => {
    if (expired) expireColdOverviewSplash();
  }, [expired]);
  useEffect(() => {
    // Only the visible splash counts toward the ceiling; a shown failure keeps
    // its Retry until the user acts, and Retry starts a fresh ceiling.
    if (!settling || expired || failed) return;
    const timer = setTimeout(() => setExpired(true), startupSplashCeilingMs);
    return () => clearTimeout(timer);
  }, [expired, failed, settling]);
  const splash = settling && !failed && !expired;
  const hidden = splash || failed;
  const recover = () => {
    setAttempt(value => value + 1);
    retry();
  };
  return (
    <StartupInitialEntry.Provider value={actor}>
      <View style={styles.layout}>
        {entry === 'overview' || (expired && entry !== 'explicit') ? (
          <ColdOverviewMountMarker />
        ) : null}
        <AppRuntimeActivation.Provider value={active}>
          <StartupSceneCovered.Provider value={hidden}>
            <StartupOverviewViewReceipts.Provider value={scope}>
              <View
                style={styles.layout}
                testID="startup-retained-scene"
                // The mounted scene stays, but touch and assistive tech reach
                // only the splash or failure notice above it.
                pointerEvents={splash ? 'none' : 'auto'}
                accessibilityElementsHidden={hidden}
                importantForAccessibility={
                  hidden ? 'no-hide-descendants' : 'auto'
                }
              >
                <StartupOverviewSelectedReportPreparation
                  owner={entry === 'overview' ? reportOwner : undefined}
                  attempt={attempt}
                >
                  {children}
                </StartupOverviewSelectedReportPreparation>
              </View>
            </StartupOverviewViewReceipts.Provider>
          </StartupSceneCovered.Provider>
        </AppRuntimeActivation.Provider>
        {failed ? (
          <View style={StyleSheet.absoluteFill}>
            {/* A startup lane failure is not an assistant settings failure. */}
            <StartupRecoveryScreen
              message={t('appEntry.startupUnavailable')}
              onRetry={recover}
            />
          </View>
        ) : splash ? (
          <View style={StyleSheet.absoluteFill}>
            <StartupLoadingScreen />
          </View>
        ) : null}
      </View>
    </StartupInitialEntry.Provider>
  );
}

const styles = StyleSheet.create({ layout: { flex: 1 } });
