import {
  conversationToolDeclarations,
  type ConversationToolDeclarations,
  type ConversationToolId,
} from '../conversationTools/conversationToolDeclarations';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../conversationTools/conversationToolOffer';

/**
 * The request a voice call describes when it registers its tools. The call
 * registers once, at call start, before the user has said anything; the app
 * looks for the user's words, a recording or a stored original only when a
 * tool is called.
 * Its realtime model supports tool calls. `searchConsent` reflects the
 * existing search permissions in the Conversation tab at call start, on a
 * call whose consent also returns search results. The consent version of the
 * call never reaches the builder: it limits what a read may return.
 */
export function voiceCallToolRequest(
  searchConsent: readonly string[] = [],
): ConversationToolRequest {
  return {
    feature: 'voice-call',
    model: { toolCalling: true, speechOnly: true },
    searchConsent,
  };
}

/** Registered on every Live call that carries Conversation tools. */
type Registered = 'registered';
/** Registered since common-tools-v5 only while the Conversation tab's
 * own search consent for that recipient is on. The query goes to the search
 * recipient under that consent; the Live grant covers only the results. */
type SearchGated = 'registered-with-search-consent';
export type LiveToolState = Registered | SearchGated;

type Policy = Readonly<{ kind: 'read' | 'action'; live: LiveToolState }>;

/** The Live policy that a declaration set implies, in declaration order. It
 * is the shared builder's answer for a voice call without search consent;
 * nothing here names a tool or a route. */
export function liveToolPolicyFrom<Id extends string>(
  declarations: ConversationToolDeclarations,
) {
  const tools = Object.values(declarations);
  const without = offerConversationTools(voiceCallToolRequest(), declarations);
  // A call's model always calls tools, so only search consent is left.
  const state = (id: string): LiveToolState =>
    without.offers(id) ? 'registered' : 'registered-with-search-consent';
  const policy = Object.freeze(
    Object.fromEntries(
      tools.map(({ id, kind }) => [
        id,
        Object.freeze({ kind, live: state(id) }),
      ]),
    ),
  ) as Readonly<Record<Id, Policy>>;
  const withState = (live: LiveToolState) =>
    Object.freeze(
      tools
        .filter(tool => policy[tool.id as Id].live === live)
        .map(tool => tool.id as Id),
    );
  return {
    policy,
    registered: withState('registered'),
    searchGated: withState('registered-with-search-consent'),
  };
}

const derived = liveToolPolicyFrom<ConversationToolId>(
  conversationToolDeclarations,
);

/**
 * Each Conversation tool and its Live state (#1131), derived from the
 * declared preconditions through `offerConversationTools`. Live registers the
 * canonical tool itself; it never declares a Voice-only copy. A text
 * Conversation tool without a declaration, or a registered one that the Live
 * registration does not carry, fails the parity test.
 */
export const liveConversationToolPolicy = derived.policy;

export type LiveConversationToolId = ConversationToolId;

/** Canonical IDs every Live call registers, in declaration order. */
export const registeredLiveConversationTools = derived.registered;

/** Canonical search IDs a v5 call appends, in declaration order, when the
 * Conversation tab's matching search consent is on at call start. */
export const searchGatedLiveConversationTools = derived.searchGated;
