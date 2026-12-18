import { createContext } from 'react';

/** Opaque attachment generation for rail events and their window-owned menus. */
export const NavigationWindowActionAttachment = createContext<{
  readonly epoch: number;
  readonly isCurrent: (epoch: number) => boolean;
}>({ epoch: 0, isCurrent: () => true });
