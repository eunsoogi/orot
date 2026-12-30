/**
 * The only reasons a declared tool may be left out of a request (#3937).
 * What a request carries is not one of them: a tool with nothing to act on is
 * still offered and answers with its declared result when it is called.
 */
export type ConversationToolExclusionReason =
  /** The selected model cannot call tools, so it gets none. */
  | 'model-cannot-call-tool'
  /** The consent that covers this search recipient is absent. */
  | 'consent-absent'
  /** The model writes its answer, and the answer itself carries the changes. */
  | 'answer-carries-it';

/** The three facts a tool can require, each with the reason a missing fact
 * gives. They describe the model and the search consent, never a route, a
 * feature or what the request carries. */
export const conversationToolPreconditions = Object.freeze({
  /** The selected model can call tools. */
  'tool-calling-model': 'model-cannot-call-tool',
  /** The Conversation tab's search consent covers this tool's recipient. */
  'search-consent': 'consent-absent',
  /** The model only speaks, so no written answer can carry a change. */
  'speech-only-model': 'answer-carries-it',
} as const satisfies Record<string, ConversationToolExclusionReason>);

export type ConversationToolPrecondition =
  keyof typeof conversationToolPreconditions;
