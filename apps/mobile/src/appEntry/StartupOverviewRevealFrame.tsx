import { finishColdOverview, markColdOverview } from './coldOverviewTrace';
import {
  StartupOverviewSelectedReportPreparation,
  type StartupOverviewReportOwner,
} from '../routes/overview/StartupOverviewReportPreparation';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { AppRuntimeActivation } from './AppRuntimeActivation';
import { collectStartupOverviewReceipts } from './collectStartupOverviewReceipts';
import { StartupLoadingScreen } from './StartupLoadingScreen';
import { StartupRecoveryScreen } from './StartupRecoveryScreen';
import { StartupOverviewViewReceipts } from './StartupOverviewViewReceipts';
import {
  createStartupOverviewSettlement,
  useStartupOverviewSplash,
} from './startupOverviewSettlement';

export type StartupOverviewEntryState =
  'arbitrating' | 'overview' | 'explicit' | 'failed';
// A non-answer may show Retry; elapsed time never approves content.
const recoveryDelayMs = 30_000;
type Lease = ReturnType<
  ReturnType<typeof createStartupOverviewSettlement>['claim']
>;

/** Keep the original route tree and store mounted. The caller supplies the
 * canonical first-entry outcome; this layer never launches or drains an inbox.
 * A genuine admission failure shows recovery, never a fabricated ready scene. */
export function StartupOverviewRevealFrame({
  entry,
  holdingMinimum,
  onRetry,
  reportOwner,
  children,
}: {
  entry: StartupOverviewEntryState;
  holdingMinimum: boolean;
  onRetry: () => void;
  reportOwner?: StartupOverviewReportOwner;
  children: ReactNode;
}) {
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
  const holding = useStartupOverviewSplash(coordinator, holdingMinimum);
  const [attempt, setAttempt] = useState(0);
  const [unanswered, setUnanswered] = useState(false);
  useEffect(() => {
    if (!holding || holdingMinimum) return;
    const timer = setTimeout(() => setUnanswered(true), recoveryDelayMs);
    return () => clearTimeout(timer);
  }, [attempt, holding, holdingMinimum]);
  const recovering =
    holding && !holdingMinimum && (entry === 'failed' || unanswered);
  const retry = () => {
    setUnanswered(false);
    setAttempt(value => value + 1);
    onRetry();
  };
  const active = !holding;
  useLayoutEffect(() => {
    if (active) {
      scope.freezeSelection();
      finishColdOverview('completed');
    }
  }, [active, scope]);
  return (
    <View style={styles.layout}>
      <AppRuntimeActivation.Provider value={active}>
        <StartupOverviewViewReceipts.Provider value={scope}>
          <View
            style={styles.layout}
            testID="startup-retained-scene"
            pointerEvents={holding ? 'none' : 'auto'}
            accessibilityElementsHidden={holding}
            importantForAccessibility={holding ? 'no-hide-descendants' : 'auto'}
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
      {holding && (
        <View style={StyleSheet.absoluteFill}>
          {recovering ? (
            <StartupRecoveryScreen onRetry={retry} />
          ) : (
            <StartupLoadingScreen />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ layout: { flex: 1 } });
