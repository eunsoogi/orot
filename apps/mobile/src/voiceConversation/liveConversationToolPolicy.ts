import { appDataReads } from '../conversationTools/appDataReads';
/** Why a canonical Conversation tool is not yet registered on a Live call.
 * Each reason names the missing owner, not a weaker Voice variant. */
export type LiveToolExclusion =
  /** The tool exists only after a typed-composer prerequisite (the recording
   * selector or typed heart-rate confirmation) that a Live call lacks. */
  | 'composer-prerequisite'
  /** A terminal local write needs a finalized Live request receipt and the
   * existing terminal confirmation. */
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
  'save-ordinary-conversation-memory': action('write-action-pending'),
  'save-past-health-history': action('write-action-pending'),
  'remember-prior-user-statement': action('write-action-pending'),
  'remember-current-user-statement': action('write-action-pending'),
  'remember-conversation-answer': action('write-action-pending'),
  'remember-daily-report': action('write-action-pending'),
  'remember-possibilities-report': action('write-action-pending'),
  'remember-health-summary': action('write-action-pending'),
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
