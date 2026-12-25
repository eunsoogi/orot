import { createContext, useContext } from 'react';
import { OverviewHealthConnectionAction } from './OverviewHealthConnectionAction';

/** Where the Daily card sends the person when the app holds no health record. */
export const DailySummaryEligibilityContext = createContext<{
  readonly onOpenHealthData?: () => void;
}>({});

/** Only an app without records needs the connection. The card keeps its own
 * recovery route unless the health heading offers this exact action. */
export function useDailyHealthConnection(needed: boolean) {
  const { onOpenHealthData } = useContext(DailySummaryEligibilityContext);
  const heading = useContext(OverviewHealthConnectionAction);
  return needed && heading !== onOpenHealthData ? onOpenHealthData : undefined;
}
