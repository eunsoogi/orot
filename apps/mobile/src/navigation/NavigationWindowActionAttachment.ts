import { createContext } from 'react';

/** Opaque attachment generation for direct native rail events only. */
export const NavigationWindowActionAttachment = createContext<{
  readonly epoch: number;
  readonly isCurrent: (epoch: number) => boolean;
}>({ epoch: 0, isCurrent: () => true });
