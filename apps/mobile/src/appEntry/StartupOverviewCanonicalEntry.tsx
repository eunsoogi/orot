import {
  createContext,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { finishColdOverview, markColdOverview } from './coldOverviewTrace';
import {
  StartupOverviewSelectedReportPreparation,
  type StartupOverviewReportOwner,
} from '../routes/overview/StartupOverviewReportPreparation';
import { AppRuntimeActivation } from './AppRuntimeActivation';
import { collectStartupOverviewReceipts } from './collectStartupOverviewReceipts';
import { StartupRecoveryScreen } from './StartupRecoveryScreen';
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
 * The route tree is shown as it renders: no loading cover, touch block or
 * accessibility hiding waits for startup receipts. Only a genuine entry
 * failure offers Retry. Unrelated startup workers still wait for the first
 * Overview frame through AppRuntimeActivation. */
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
  const failed = entry === 'failed' && settling;
  const recover = () => {
    setAttempt(value => value + 1);
    retry();
  };
  return (
    <StartupInitialEntry.Provider value={actor}>
      <View style={styles.layout}>
        <AppRuntimeActivation.Provider value={active}>
          <StartupOverviewViewReceipts.Provider value={scope}>
            <View
              style={styles.layout}
              testID="startup-retained-scene"
              // The mounted scene stays, but assistive tech reads only the notice.
              accessibilityElementsHidden={failed}
              importantForAccessibility={
                failed ? 'no-hide-descendants' : 'auto'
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
        </AppRuntimeActivation.Provider>
        {failed ? (
          <View style={StyleSheet.absoluteFill}>
            <StartupRecoveryScreen onRetry={recover} />
          </View>
        ) : null}
      </View>
    </StartupInitialEntry.Provider>
  );
}

const styles = StyleSheet.create({ layout: { flex: 1 } });
