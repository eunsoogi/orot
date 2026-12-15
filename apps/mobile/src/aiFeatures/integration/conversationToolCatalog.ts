import {
  conversationToolDeclarations,
  conversationToolGroups,
  type ConversationToolDeclarations,
  type ConversationToolGroup,
} from '../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import {
  conversationRequestContents,
  type ConversationToolPrecondition,
} from '../../conversationTools/conversationToolPreconditions';
import { liveToolPolicyFrom } from '../../voiceConversation/liveConversationToolPolicy';
import { liveCommonCatalog } from '../../voiceConversation/liveConversationReadCatalog';
import { widestLiveCommonPolicy } from '../../voiceSettings/liveResponsesSettingsIdentity';

/** Purpose groups shown in Settings, in display order. */
export const conversationToolCatalogGroups = conversationToolGroups;
export type ConversationToolCatalogGroup = ConversationToolGroup;

/** Whether a route can call a tool. These are registration facts, not a
 * permission check: consent, scope and confirmation still apply per request.
 * A tool a route leaves out shows the declared precondition it lacks there. */
export type ConversationToolRouteState =
  | 'available'
  | 'with-search-consent'
  /** The registration lacks a tool whose preconditions the route meets, for
   * example an older voice call consent version. Never shown as available. */
  | 'unavailable'
  | Exclude<ConversationToolPrecondition, 'search-consent'>;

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
  /** Tools that Live does not register, counted from the rows above. */
  readonly liveUnavailable: number;
}

/** The widest request a text Conversation can make: every request fact and
 * model capability, no search consent assumed. Settings shows what such a
 * request is offered, so a tool is never shown as available on text unless
 * some text request can get it. */
const widestTextRequest = {
  feature: 'conversation',
  model: { toolCalling: true, onDevice: true },
  searchConsent: [],
  contains: conversationRequestContents,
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
  const text = offerConversationTools(widestTextRequest, declarations);
  const textState = (id: string): ConversationToolRouteState => {
    if (text.offers(id)) return 'available';
    const missing = text.excluded.find(item => item.id === id)!.precondition;
    return missing === 'search-consent' ? 'with-search-consent' : missing;
  };
  const liveState = (id: string): ConversationToolRouteState => {
    const state = livePolicy[id]!.live;
    if (state === 'registered')
      return live.has(id) ? 'available' : 'unavailable';
    if (state === 'registered-with-search-consent')
      return live.has(id) ? 'with-search-consent' : 'unavailable';
    // A wider registration than the preconditions allow is still shown.
    return live.has(id) ? 'available' : state;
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
    liveUnavailable: entries.filter(
      ({ entry }) =>
        entry.live !== 'available' && entry.live !== 'with-search-consent',
    ).length,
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
