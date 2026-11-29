import { createContext, type ReactNode } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

/** Only the canonical At a Glance root supplies the dashboard to its Conversation owner. */
export const ConversationOverviewContent = createContext<{
  readonly body: ReactNode;
  readonly ownership?: NavigationRouteOwnership;
} | null>(null);

/** A retained dashboard is still mounted when the Records or Settings tab is selected. */
export const ConversationOverviewVisibility = createContext(true);

/** A docked Overview keeps the full caution in its independently scrollable reading area. */
export const OverviewComposerDisclosureInScroll = createContext(false);
