import type { SavedHealthPattern } from '../savedHealthPattern';

/** Synthetic comparison previously stored by the protected Conversation writer. */
export const savedHealthPattern: Extract<SavedHealthPattern, { version: 1 }> = {
  version: 1,
  planId: 'same_civil_day:body-mass:systolic-pressure:lower_vs_upper_observed',
  window: {
    fromInclusive: '2026-09-01T00:00:00Z',
    toExclusive: '2026-09-29T00:00:00Z',
    timeZone: 'UTC',
  },
  status: 'ready',
  presentation: 'difference-first',
  outcomeDifference: 20,
  worthwhileDifference: 5,
  exposureSplit: 70,
  lower: { mean: 120, count: 4 },
  upper: { mean: 140, count: 4 },
};
