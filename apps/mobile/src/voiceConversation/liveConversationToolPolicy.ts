/** Why a canonical Conversation tool is not yet registered on a Live call.
 * Each reason names the missing owner, not a weaker Voice variant. */
export type LiveToolExclusion =
  /** Native Live transport and result validation admit only the
   * health-context result shape. */
  | 'native-catalog-pending'
  /** The tool exists only after a typed-composer prerequisite (the recording
   * selector or typed heart-rate confirmation) that a Live call lacks. */
  | 'composer-prerequisite'
  /** External search needs its per-query transfer consent owner on Live. */
  | 'external-consent-pending'
  /** A terminal local write needs a finalized Live request receipt and the
   * existing terminal confirmation. */
  | 'write-action-pending';

type Policy = Readonly<{
  kind: 'read' | 'action';
  live: 'registered' | LiveToolExclusion;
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
  'local-health-context': read('registered'),
  'local-personal-records': read('native-catalog-pending'),
  'local-reviewed-memory': read('native-catalog-pending'),
  'local-medical-documents': read('native-catalog-pending'),
  'local-generated-artifacts': read('native-catalog-pending'),
  'local-conversation-artifacts': read('native-catalog-pending'),
  'local-research-artifacts': read('native-catalog-pending'),
  'artifact-personal-source': read('native-catalog-pending'),
  'artifact-reviewed-memory-source': read('native-catalog-pending'),
  'local-saved-recording-transcript': read('composer-prerequisite'),
  'local-typed-heart-rate': read('composer-prerequisite'),
  'public-web-search': read('external-consent-pending'),
  'europe-pmc-publication-search': read('external-consent-pending'),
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

/** Canonical IDs a Live call registers, in policy order. */
export const registeredLiveConversationTools = Object.freeze(
  (
    Object.entries(liveConversationToolPolicy) as [
      LiveConversationToolId,
      Policy,
    ][]
  )
    .filter(([, policy]) => policy.live === 'registered')
    .map(([id]) => id),
);
