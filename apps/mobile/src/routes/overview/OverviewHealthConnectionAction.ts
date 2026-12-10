import { createContext } from 'react';

/** The action actually offered by this Overview's health heading, if any. */
export const OverviewHealthConnectionAction = createContext<
  (() => void) | undefined
>(undefined);
