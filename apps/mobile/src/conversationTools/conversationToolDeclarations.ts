import type { ConversationToolPrecondition } from './conversationToolPreconditions';

/** Settings > AI tools purpose groups, in display order. */
export const conversationToolGroups = [
  'health',
  'records',
  'memory',
  'saved',
  'search',
  'save',
] as const;
export type ConversationToolGroup = (typeof conversationToolGroups)[number];

/** One canonical Conversation tool. Its key in a declaration set is the
 * Settings copy key (`settings.aiTools.tool.<key>.name|description`). */
export interface ConversationToolDeclaration<Id extends string = string> {
  readonly id: Id;
  readonly kind: 'read' | 'action';
  /** Facts a request must have before this tool is offered, in the order
   * they are checked. The shared builder reports the first missing one. */
  readonly requires: readonly ConversationToolPrecondition[];
  readonly group: ConversationToolGroup;
}

export type ConversationToolDeclarations = Readonly<
  Record<string, ConversationToolDeclaration>
>;

const read = <const Id extends string>(
  id: Id,
  group: ConversationToolGroup,
  ...requires: ConversationToolPrecondition[]
) =>
  ({
    id,
    kind: 'read',
    requires: [
      ...requires,
      'read-consent',
    ] as readonly ConversationToolPrecondition[],
    group,
  }) as const;
const action = <const Id extends string>(
  id: Id,
  group: ConversationToolGroup,
  ...requires: ConversationToolPrecondition[]
) => ({ id, kind: 'action', requires, group }) as const;

/** A save of the user's words acts on a request the app finalized. */
const userSave = [
  'finalized-user-request',
  'user-authored-request',
] as const satisfies readonly ConversationToolPrecondition[];

/** A save of a stored original needs no finalized words from a call: the app
 * picks the original and the user approves that original on screen. */
const generatedSave = [
  'generated-save-request',
  'open-ended-request',
] as const satisfies readonly ConversationToolPrecondition[];

/**
 * The single source of the Conversation tools (#3895, #3938): ID, kind,
 * preconditions, Settings group and copy key. Each tool definition takes its
 * ID from here. Whether a request is offered a tool is decided only by
 * `offerConversationTools` from these preconditions; the voice call policy
 * (#1131) and the Settings catalog (#3774) are derived from the same result.
 * Tests pin the declarations to the text and voice builders both ways.
 */
export const conversationToolDeclarations = Object.freeze({
  health: read('local-health-context', 'health', 'health-context-source'),
  records: read('local-personal-records', 'records'),
  memory: read('local-reviewed-memory', 'memory'),
  documents: read('local-medical-documents', 'records'),
  summaries: read('local-generated-artifacts', 'saved', 'summary-catalog'),
  conversations: read(
    'local-conversation-artifacts',
    'saved',
    'conversation-catalog',
  ),
  research: read('local-research-artifacts', 'saved', 'research-catalog'),
  recordSource: read('artifact-personal-source', 'records', 'artifact-catalog'),
  memorySource: read(
    'artifact-reviewed-memory-source',
    'memory',
    'artifact-catalog',
  ),
  recordingTranscript: read(
    'local-saved-recording-transcript',
    'records',
    'recording-in-request',
  ),
  web: read('public-web-search', 'search', 'search-consent'),
  literature: read('europe-pmc-publication-search', 'search', 'search-consent'),
  ordinaryMemory: action(
    'save-ordinary-conversation-memory',
    'save',
    ...userSave,
    'open-ended-request',
    'ordinary-memory-to-propose',
    'tool-calling-model',
  ),
  // A canned shortcut prompt may still carry a past health statement.
  statedMemory: action(
    'save-past-health-history',
    'save',
    'finalized-user-request',
    'open-ended-request',
    'health-history-to-save',
  ),
  priorStatement: action(
    'remember-prior-user-statement',
    'save',
    ...userSave,
    'open-ended-request',
    'prior-user-statement',
    'tool-calling-model',
  ),
  currentStatement: action(
    'remember-current-user-statement',
    'save',
    ...userSave,
    'statement-to-remember',
    'tool-calling-model',
  ),
  answer: action(
    'remember-conversation-answer',
    'save',
    ...generatedSave,
    'answer-to-save',
    'tool-calling-model',
  ),
  dailyReport: action(
    'remember-daily-report',
    'save',
    ...generatedSave,
    'daily-report-to-bookmark',
    'tool-calling-model',
  ),
  possibilities: action(
    'remember-possibilities-report',
    'save',
    ...generatedSave,
    'possibility-report-to-bookmark',
    'tool-calling-model',
  ),
  healthSummary: action(
    'remember-health-summary',
    'save',
    ...generatedSave,
    'health-summary-to-bookmark',
    'tool-calling-model',
  ),
  visitQuestions: action(
    'remember-visit-questions',
    'save',
    ...generatedSave,
    'visit-questions-to-bookmark',
    'tool-calling-model',
  ),
} satisfies ConversationToolDeclarations);

export type ConversationToolCopyKey = keyof typeof conversationToolDeclarations;
export type ConversationToolId =
  (typeof conversationToolDeclarations)[ConversationToolCopyKey]['id'];

/** Declared IDs by copy key, for the modules that define each tool. */
export const conversationToolIds = Object.freeze(
  Object.fromEntries(
    Object.entries(conversationToolDeclarations).map(([key, tool]) => [
      key,
      tool.id,
    ]),
  ) as {
    readonly [
      Key in ConversationToolCopyKey
    ]: (typeof conversationToolDeclarations)[Key]['id'];
  },
);
