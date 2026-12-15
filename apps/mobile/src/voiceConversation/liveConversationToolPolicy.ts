import {
  conversationToolDeclarations,
  type ConversationToolDeclarations,
  type ConversationToolId,
  type LiveToolState,
} from '../conversationTools/conversationToolDeclarations';

type Policy = Readonly<{ kind: 'read' | 'action'; live: LiveToolState }>;

/** The Live policy that a declaration set implies, in declaration order. */
export function liveToolPolicyFrom<Id extends string>(
  declarations: ConversationToolDeclarations,
) {
  const tools = Object.values(declarations);
  const policy = Object.freeze(
    Object.fromEntries(
      tools.map(({ id, kind, live }) => [id, Object.freeze({ kind, live })]),
    ),
  ) as Readonly<Record<Id, Policy>>;
  const withState = (live: LiveToolState) =>
    Object.freeze(
      tools.filter(tool => tool.live === live).map(tool => tool.id as Id),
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
 * Each text Conversation tool and its Live state (#1131), derived from
 * `conversationToolDeclarations`. Live registers the canonical tool itself;
 * it never declares a Voice-only copy. A text Conversation tool without a
 * declaration, or a registered one that the Live registration does not
 * carry, fails the parity test.
 */
export const liveConversationToolPolicy = derived.policy;

export type LiveConversationToolId = ConversationToolId;

/** Canonical IDs every v4 Live call registers, in declaration order. */
export const registeredLiveConversationTools = derived.registered;

/** Canonical search IDs a v5 call appends, in declaration order, when the
 * Conversation tab's matching search consent is on at call start. */
export const searchGatedLiveConversationTools = derived.searchGated;
