import { isLiveSaveTool } from './liveSaveCatalog';
import {
  conversationToolDeclarations,
  type ConversationToolDeclarations,
  type ConversationToolId,
} from '../conversationTools/conversationToolDeclarations';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../conversationTools/conversationToolOffer';
import type { ConversationToolPrecondition } from '../conversationTools/conversationToolPreconditions';
import { conversationReadTargets } from '../conversationTools/conversationToolRequest';

/** The app finds these words in its own transcript only when a save is called. */
const spokenWordsSave = [
  'finalized-user-request',
  'user-authored-request',
  'ordinary-memory-to-propose',
  'health-history-to-save',
  'prior-user-statement',
  'statement-to-remember',
] as const satisfies ConversationToolRequest['contains'];

const storedOriginalSave = [
  'generated-save-request',
  'open-ended-request',
  'answer-to-save',
  'daily-report-to-bookmark',
  'health-summary-to-bookmark',
  'possibility-report-to-bookmark',
  'visit-questions-to-bookmark',
] as const satisfies ConversationToolRequest['contains'];

/**
 * The request a voice call describes when it registers its tools. The call
 * registers once, at call start, before the user has said anything, so nothing
 * is there to save yet. The saves are registered anyway: the app looks for the
 * user's words or the stored original only when a save is called, and refuses
 * the save when it finds none.
 * Its realtime model supports tool calls. `searchConsent` reflects the
 * existing search permissions in the Conversation tab at call start.
 */
export function voiceCallToolRequest(
  searchConsent: readonly string[] = [],
  transfer?: readonly { readonly name: string }[],
  readTargets = conversationReadTargets(),
  savedRecordings = true,
): ConversationToolRequest {
  // An older grant registers no save, so the call offers none either.
  const saves = transfer?.some(tool => isLiveSaveTool(tool.name)) ?? true;
  return {
    feature: 'voice-call',
    model: { toolCalling: true, onDevice: false },
    searchConsent,
    // Older grants need a new consent before any additional read can be offered.
    readConsent: transfer?.map(tool => tool.name),
    contains: [
      ...readTargets,
      // The user names a recording while the call runs, not before it.
      ...(savedRecordings ? (['recording-in-request'] as const) : []),
      ...(saves ? [...spokenWordsSave, ...storedOriginalSave] : []),
    ],
  };
}

/** Registered on every Live call that carries Conversation tools. */
type Registered = 'registered';
/** Registered on a common-tools-v5 call only while the Conversation tab's
 * own search consent for that recipient is on. The query goes to the search
 * recipient under that consent; the Live grant covers only the results. */
type SearchGated = 'registered-with-search-consent';
/** Not registered: the first declared precondition a voice call lacks. */
export type LiveToolState =
  | Registered
  | SearchGated
  | Exclude<ConversationToolPrecondition, 'search-consent'>;

type Policy = Readonly<{ kind: 'read' | 'action'; live: LiveToolState }>;

/** The Live policy that a declaration set implies, in declaration order. It
 * is the shared builder's answer for a voice call without and with every
 * search consent; nothing here names a tool or a route. */
export function liveToolPolicyFrom<Id extends string>(
  declarations: ConversationToolDeclarations,
) {
  const tools = Object.values(declarations);
  const searchTools = tools
    .filter(tool => tool.requires.includes('search-consent'))
    .map(tool => tool.id);
  const without = offerConversationTools(voiceCallToolRequest(), declarations);
  const withSearch = offerConversationTools(
    voiceCallToolRequest(searchTools),
    declarations,
  );
  const state = (id: string): LiveToolState => {
    if (without.offers(id)) return 'registered';
    if (withSearch.offers(id)) return 'registered-with-search-consent';
    // With every consent on, only a missing request or model fact is left.
    const missing = withSearch.excluded.find(item => item.id === id)!;
    return missing.precondition as LiveToolState;
  };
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

/** Canonical IDs every v4 Live call registers, in declaration order. */
export const registeredLiveConversationTools = derived.registered;

/** Canonical search IDs a v5 call appends, in declaration order, when the
 * Conversation tab's matching search consent is on at call start. */
export const searchGatedLiveConversationTools = derived.searchGated;
