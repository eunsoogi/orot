import {
  conversationToolDeclarations,
  conversationToolGroups,
  type ConversationToolDeclarations,
  type ConversationToolGroup,
} from '../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { liveToolPolicyFrom } from '../../voiceConversation/liveConversationToolPolicy';
import { liveCommonCatalog } from '../../voiceConversation/liveConversationReadCatalog';
import { widestLiveCommonPolicy } from '../../voiceSettings/liveResponsesSettingsIdentity';

/** Purpose groups shown in Settings, in display order. */
export const conversationToolCatalogGroups = conversationToolGroups;
export type ConversationToolCatalogGroup = ConversationToolGroup;

/** Whether a route can call a tool, in the four state words of Settings.
 * These are registration facts, not a permission check: consent, scope and
 * confirmation still apply per request. Precondition names never reach the
 * screen; the shared builder's reasons only select one of these states. */
export type ConversationToolRouteState =
  | 'available'
  | 'with-search-consent'
  /** Not supported on this route (no pill). */
  | 'text-only';

/** The conversation routes each row reports, in display order. Each is a
 * route-state field of `ConversationToolCatalogEntry`; Settings draws its
 * pills from this list, so it keeps no route list of its own. */
export const conversationToolRoutes = ['text', 'live'] as const;
export type ConversationToolRoute = (typeof conversationToolRoutes)[number];

type Declared = typeof conversationToolDeclarations;

export interface ConversationToolCatalogEntry<
  D extends ConversationToolDeclarations = Declared,
> {
  /** Canonical ID for keys and tests only; the screen never renders it. */
  readonly id: D[keyof D]['id'];
  /** Names only localized copy; the declaration key. */
  readonly copyKey: keyof D & string;
  readonly kind: 'read' | 'action';
  readonly text: ConversationToolRouteState;
  readonly live: ConversationToolRouteState;
}

export interface ConversationToolCatalog<
  D extends ConversationToolDeclarations = Declared,
> {
  readonly groups: readonly {
    readonly group: ConversationToolCatalogGroup;
    readonly tools: readonly ConversationToolCatalogEntry<D>[];
  }[];
}

/** A request with a model that calls tools and no search consent assumed. */
const textRequest = {
  feature: 'conversation',
  model: { toolCalling: true },
  searchConsent: [],
} as const;

/** Projects a declaration set onto the Settings rows. Row order inside a
 * group is the declaration order; empty groups are left out. Both route
 * states come from the shared builder's declared reasons. */
export function projectConversationToolCatalog<
  D extends ConversationToolDeclarations,
>(
  declarations: D,
  liveRegistered: readonly string[],
): ConversationToolCatalog<D> {
  const live = new Set(liveRegistered);
  const livePolicy = liveToolPolicyFrom<string>(declarations).policy;
  const text = offerConversationTools(textRequest, declarations);
  const needsConsent = new Set<string>(
    text.excluded.flatMap(({ id, reason }) =>
      reason === 'consent-absent' ? [id] : [],
    ),
  );
  // A written answer does what a tool it carries itself would do.
  const textState = (id: string): ConversationToolRouteState =>
    needsConsent.has(id) ? 'with-search-consent' : 'available';
  // A row never claims a tool the Live registration does not carry.
  const liveState = (id: string): ConversationToolRouteState => {
    if (!live.has(id)) return 'text-only';
    return livePolicy[id]!.live === 'registered'
      ? 'available'
      : 'with-search-consent';
  };
  const entries = Object.entries(declarations).map(([copyKey, tool]) => ({
    group: tool.group,
    entry: {
      id: tool.id,
      copyKey,
      kind: tool.kind,
      text: textState(tool.id),
      live: liveState(tool.id),
    } as ConversationToolCatalogEntry<D>,
  }));
  return {
    groups: conversationToolCatalogGroups
      .map(group => ({
        group,
        tools: entries
          .filter(item => item.group === group)
          .map(item => item.entry),
      }))
      .filter(item => item.tools.length > 0),
  };
}

/**
 * The read-only Settings catalog, projected from `conversationToolDeclarations`
 * (#3895), whose tests pin it to the text tool builders and to the Live
 * registration. Live availability is read from the widest catalog the app can
 * register (`widestLiveCommonPolicy`), so a tool the Live manifest does not
 * carry is never shown as available there, whatever its declaration says.
 * Internal IDs, schemas and provider details stay out of the result.
 */
export function conversationToolCatalog(
  liveRegistered: readonly string[] = liveCommonCatalog(
    widestLiveCommonPolicy,
  ).manifest.tools.map(tool => tool.name),
): ConversationToolCatalog {
  return projectConversationToolCatalog(
    conversationToolDeclarations,
    liveRegistered,
  );
}
