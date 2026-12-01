import { createContext, type ReactNode } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

/** Only the canonical At a Glance root supplies the dashboard to its Conversation owner. */
export const ConversationOverviewContent = createContext<{
  readonly body: ReactNode;
  readonly ownership?: NavigationRouteOwnership;
} | null>(null);

/** A retained dashboard is still mounted when the Records or Settings tab is selected. */
export const ConversationOverviewVisibility = createContext(true);

/** The Overview dock omits the separate footer without changing other composers. */
export const OverviewComposerOmitsFooter = createContext(false);
