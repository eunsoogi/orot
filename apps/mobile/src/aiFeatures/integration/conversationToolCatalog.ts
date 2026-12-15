import {
  conversationToolDeclarations,
  conversationToolGroups,
  conversationToolIds,
  type ConversationToolDeclarations,
  type ConversationToolGroup,
} from '../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { conversationRequestContents } from '../../conversationTools/conversationToolPreconditions';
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
  | 'text-only'
  /** Not supported on Live yet, and a delivering issue is open. */
  | 'pending';

/**
 * Tools Settings describes as being prepared for Live. This is a display
 * fact, not an offer decision: the shared builder never reads it, and a test
 * fails when a listed tool is offered on a voice call. Each entry names the
 * issue that delivers the Live route.
 */
export const livePreparedConversationTools: readonly string[] = Object.freeze([
  // #3940: saving what the user said, on voice calls.
  conversationToolIds.statedMemory,
]);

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
  /** The subset of `liveUnavailable` being prepared for Live; only these
   * may be described as coming to Live. */
  readonly livePending: number;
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
  // Offered: supported. Left out only for search consent: supported with
  // search consent. Any other declared reason: not supported.
  const textState = (id: string): ConversationToolRouteState => {
    if (text.offers(id)) return 'available';
    const missing = text.excluded.find(item => item.id === id)!.precondition;
    return missing === 'search-consent' ? 'with-search-consent' : 'text-only';
  };
  // On Live the registration decides what is carried; the builder's voice
  // call answer says which carried tool needs search consent. A tool Live
  // does not carry is not supported unless it is being prepared.
  const liveState = (id: string): ConversationToolRouteState => {
    if (live.has(id))
      return livePolicy[id]!.live === 'registered-with-search-consent'
        ? 'with-search-consent'
        : 'available';
    return livePreparedConversationTools.includes(id) ? 'pending' : 'text-only';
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
      ({ entry }) => entry.live === 'pending' || entry.live === 'text-only',
    ).length,
    livePending: entries.filter(({ entry }) => entry.live === 'pending').length,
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
