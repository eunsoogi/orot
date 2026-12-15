import {
  conversationToolRoutes,
  type ConversationToolCatalogEntry,
  type ConversationToolRoute,
  type ConversationToolRouteState,
} from '../aiFeatures/integration/conversationToolCatalog';
import { t } from '../i18n';
import type { AppPillTone } from '../layout/AppPill';

export interface SettingsAiToolPill {
  readonly key: string;
  readonly label: string;
  readonly tone: AppPillTone;
}

/** Only the route states; IDs and copy keys never reach a pill or label. */
type Entry = Pick<ConversationToolCatalogEntry, ConversationToolRoute>;

const routeName = (route: ConversationToolRoute) =>
  t(`settings.aiTools.route.${route}`);

/**
 * Pills for one catalog row, walking the catalog's own route list so a new
 * route or a changed route state needs no screen change. A supported route is
 * a filled pill with its name alone; a route being prepared is a neutral pill
 * that says so; a route the tool does not use gets no pill. Search consent is
 * one neutral pill per row, after the routes it qualifies.
 */
export function settingsAiToolPills(tool: Entry): SettingsAiToolPill[] {
  const pills: SettingsAiToolPill[] = [];
  for (const route of conversationToolRoutes) {
    const state: ConversationToolRouteState = tool[route];
    if (state === 'available' || state === 'with-search-consent')
      pills.push({
        key: `route-${route}`,
        label: routeName(route),
        tone: 'filled',
      });
    else if (state === 'pending')
      pills.push({
        key: `pending-${route}`,
        label: t('settings.aiTools.pill.pending', { route: routeName(route) }),
        tone: 'neutral',
      });
  }
  if (
    conversationToolRoutes.some(route => tool[route] === 'with-search-consent')
  )
    pills.push({
      key: 'search-consent',
      label: t('settings.aiTools.pill.searchConsent'),
      tone: 'neutral',
    });
  return pills;
}

/** Every route's state in words, including routes that have no pill, so
 * VoiceOver never depends on what is (or is not) drawn. */
export function settingsAiToolSpokenRoutes(tool: Entry): string {
  return conversationToolRoutes
    .map(route =>
      t(`settings.aiTools.spoken.${tool[route]}`, { route: routeName(route) }),
    )
    .join(' ');
}
