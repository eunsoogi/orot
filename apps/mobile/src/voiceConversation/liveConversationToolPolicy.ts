import { appDataReads } from '../conversationTools/appDataReads';
/** Why a canonical Conversation tool is not yet registered on a Live call.
 * Each reason names the missing owner, not a weaker Voice variant. */
export type LiveToolExclusion =
  /** The tool requires a typed-composer prerequisite (recording selector,
   * typed heart-rate confirmation, or current-turn sidecar sentence index)
   * that a Live call lacks. */
  | 'composer-prerequisite'
  /** The tool requires an Apple on-device or ChatGPT plan owner plus
   * typed-composer prerequisites that remote Live Responses calls lack. */
  | 'provider-or-composer-prerequisite'
  /** A terminal local write needs an app-finalized Live user request receipt
   * and an active Conversation request owner; native registration stays off
   * until a verified finalized input source exists. */
  | 'write-action-pending';

/** Registered on a common-tools-v5 call only while the Conversation tab's
 * own search consent for that recipient is on. The query goes to the search
 * recipient under that consent; the Live grant covers only the results. */
type SearchGated = 'registered-with-search-consent';

type Policy = Readonly<{
  kind: 'read' | 'action';
  live: 'registered' | SearchGated | LiveToolExclusion;
}>;

const read = (live: Policy['live']): Policy => ({ kind: 'read', live });
const action = (live: Policy['live']): Policy => ({ kind: 'action', live });

/**
 * The one list of text Conversation tools and their Live state (#1131). Live
 * registers the canonical tool itself; it never declares a Voice-only copy.
 * A Conversation tool missing here, or a registered one that the Live
 * registration does not carry, fails the parity test.
 */
export const liveConversationToolPolicy = Object.freeze({
  [appDataReads.health]: read('registered'),
  [appDataReads.personal]: read('registered'),
  [appDataReads.memory]: read('registered'),
  [appDataReads.documents]: read('registered'),
  [appDataReads.generated]: read('registered'),
  [appDataReads.conversation]: read('registered'),
  [appDataReads.research]: read('registered'),
  [appDataReads.personalSource]: read('registered'),
  [appDataReads.memorySource]: read('registered'),
  'local-saved-recording-transcript': read('composer-prerequisite'),
  'local-typed-heart-rate': read('composer-prerequisite'),
  'public-web-search': read('registered-with-search-consent'),
  'europe-pmc-publication-search': read('registered-with-search-consent'),
  'save-ordinary-conversation-memory': action('composer-prerequisite'),
  'save-past-health-history': action('write-action-pending'),
  'remember-prior-user-statement': action('provider-or-composer-prerequisite'),
  'remember-current-user-statement': action(
    'provider-or-composer-prerequisite',
  ),
  'remember-conversation-answer': action('provider-or-composer-prerequisite'),
  'remember-daily-report': action('provider-or-composer-prerequisite'),
  'remember-possibilities-report': action('provider-or-composer-prerequisite'),
  'remember-health-summary': action('provider-or-composer-prerequisite'),
} satisfies Record<string, Policy>);

export type LiveConversationToolId = keyof typeof liveConversationToolPolicy;

const withState = (live: Policy['live']) =>
  Object.freeze(
    (
      Object.entries(liveConversationToolPolicy) as [
        LiveConversationToolId,
        Policy,
      ][]
    )
      .filter(([, policy]) => policy.live === live)
      .map(([id]) => id),
  );

/** Canonical IDs every v4 Live call registers, in policy order. */
export const registeredLiveConversationTools = withState('registered');

/** Canonical search IDs a v5 call appends, in policy order, when the
 * Conversation tab's matching search consent is on at call start. */
export const searchGatedLiveConversationTools = withState(
  'registered-with-search-consent',
);
