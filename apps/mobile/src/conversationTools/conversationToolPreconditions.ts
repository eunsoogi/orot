/**
 * The only reasons a declared tool may be left out of a request (#3937).
 * A route never leaves a tool out because of which route it is; it leaves a
 * tool out because the request it builds lacks one of these facts.
 */
export type ConversationToolExclusionReason =
  /** The selected model cannot call this tool. */
  | 'model-cannot-call-tool'
  /** The consent that covers this feature and recipient is absent. */
  | 'consent-absent'
  /** The request has nothing for this tool to act on. */
  | 'request-lacks-target';

/**
 * Facts about one request that a tool can require, each with the reason a
 * missing fact gives. They describe the request, its model and its consent,
 * never a route. Order here is the order Settings copy is reviewed in.
 */
export const conversationToolPreconditions = Object.freeze({
  /** The selected model can call tools. */
  'tool-calling-model': 'model-cannot-call-tool',
  /** The selected model runs on this device, so a local save can be bound to
   * its live ownership without a remote recipient. */
  'on-device-model': 'model-cannot-call-tool',
  /** The Conversation tab's search consent covers this tool's recipient. */
  'search-consent': 'consent-absent',
  /** A versioned transfer grant may cover only a subset of local reads. */
  'read-consent': 'consent-absent',
  /** A read needs its source bound to the request. A citation can point
   * into any available catalog. An empty catalog still counts as bound. */
  'health-context-source': 'request-lacks-target',
  'summary-catalog': 'request-lacks-target',
  'conversation-catalog': 'request-lacks-target',
  'research-catalog': 'request-lacks-target',
  'artifact-catalog': 'request-lacks-target',
  /** The app finalized the user's request before the tools were chosen. A
   * voice call registers its tools at call start, before any request. */
  'finalized-user-request': 'request-lacks-target',
  /** The request text is the user's own words: not a canned shortcut prompt
   * and not a selected recording standing in for the request. */
  'user-authored-request': 'request-lacks-target',
  /** The user can ask to save an original the app stored: in their own typed
   * words, or during a call, where approving the exact original on screen
   * stands in for finalized words. */
  'generated-save-request': 'request-lacks-target',
  /** The user can name a saved recording in this request, typed or during a
   * call, and it can be looked up; or the request is bound to one. */
  'recording-in-request': 'request-lacks-target',
  /** The request is not narrowed to one statement the user cued to
   * remember. A cued request binds only that statement, so it has no target
   * for any other save. */
  'open-ended-request': 'request-lacks-target',
  /** The request is retained in the conversation, so a past health
   * statement in it (or in an admitted earlier turn) can be saved. */
  'health-history-to-save': 'request-lacks-target',
  /** The request carries an ordinary memory the app can propose, and the
   * model that would propose it is still the current owner. */
  'ordinary-memory-to-propose': 'request-lacks-target',
  /** The current typed statement can be remembered: the request is
   * retained, its save can be confirmed and its model owner is current. */
  'statement-to-remember': 'request-lacks-target',
  /** The conversation holds an earlier statement the user wrote that can be
   * remembered under the current model owner. */
  'prior-user-statement': 'request-lacks-target',
  /** The conversation holds an admitted answer that can be saved and
   * confirmed. */
  'answer-to-save': 'request-lacks-target',
  /** A saved Daily Report of this conversation is on screen to bookmark. */
  'daily-report-to-bookmark': 'request-lacks-target',
  /** A saved health summary of this conversation is on screen to bookmark. */
  'health-summary-to-bookmark': 'request-lacks-target',
  /** A saved disease possibility report of this conversation is on screen
   * to bookmark. */
  'possibility-report-to-bookmark': 'request-lacks-target',
  /** Saved Visit Questions of this conversation are on screen with a current
   * link admission and current model owner. */
  'visit-questions-to-bookmark': 'request-lacks-target',
} as const satisfies Record<string, ConversationToolExclusionReason>);

export type ConversationToolPrecondition =
  keyof typeof conversationToolPreconditions;

/** Facts that come from what a request carries, not from its model or
 * consent. A route lists the ones its request has. */
export type ConversationRequestContent = Exclude<
  ConversationToolPrecondition,
  'tool-calling-model' | 'on-device-model' | 'search-consent' | 'read-consent'
>;

export const conversationRequestContents = Object.freeze(
  (
    Object.keys(conversationToolPreconditions) as ConversationToolPrecondition[]
  ).filter(
    (fact): fact is ConversationRequestContent =>
      conversationToolPreconditions[fact] === 'request-lacks-target',
  ),
);
