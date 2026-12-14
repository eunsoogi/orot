import {
  createContext,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react';
import type {
  StartupOverviewCommittedGroup,
  StartupOverviewFrame,
  StartupOverviewGroup,
} from './startupOverviewSettlement';

type Selection = StartupOverviewFrame['selection'];
// The exact startup route may collect these only within its own render scope.
export const StartupOverviewViewReceipts = createContext<
  | {
      record(
        group: StartupOverviewGroup,
        state?: StartupOverviewCommittedGroup,
        traceAttempt?: number,
      ): () => void;
      selection(state: Selection): () => void;
      currentSelection?: () => Selection | undefined;
      subscribeSelection?: (listener: () => void) => () => void;
    }
  | undefined
>(undefined);

/** React-commit evidence, not a paint acknowledgement. A replaced or hidden
 * leaf retracts its old receipt, and uncommitted renders report nothing. */
export function useStartupOverviewGroupReceipt(
  group: StartupOverviewGroup | undefined,
  state?: StartupOverviewCommittedGroup,
  traceAttempt?: number,
) {
  const sink = useContext(StartupOverviewViewReceipts);
  useLayoutEffect(() => {
    if (!group || !sink) return;
    // Keep ordinary receipts independent of the optional diagnostic argument.
    return traceAttempt === undefined
      ? sink.record(group, state)
      : sink.record(group, state, traceAttempt);
  }, [sink, group, state, traceAttempt]);
}

export function useStartupOverviewSelectionReceipt(state: Selection) {
  const sink = useContext(StartupOverviewViewReceipts);
  useLayoutEffect(() => sink?.selection(state), [sink, state]);
}

// Visit has two independent sources: currently rendered template and exact
// saved preview. A provisional empty from either alone cannot release startup.
export const StartupVisitPreviewReceipt = createContext<
  StartupOverviewCommittedGroup | undefined
>(undefined);

const noSelection = () => undefined;
const noSubscribe = () => () => {};

export function useStartupOverviewCommittedSelection(enabled = true) {
  const startup = useContext(StartupOverviewViewReceipts);
  const scope = enabled ? startup : undefined;
  return useSyncExternalStore(
    scope?.subscribeSelection ?? noSubscribe,
    scope?.currentSelection ?? noSelection,
  );
}
