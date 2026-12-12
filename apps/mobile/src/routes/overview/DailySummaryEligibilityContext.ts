import { createContext } from 'react';

/** Only the authoritative owner of eligible health records can confirm absence. */
export const DailySummaryEligibilityContext = createContext<{
  readonly hasEligibleHealthRecords?: boolean;
  readonly onOpenHealthData?: () => void;
}>({});
