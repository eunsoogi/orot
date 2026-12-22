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

const read = <const Id extends string>(id: Id, group: ConversationToolGroup) =>
  ({ id, kind: 'read', requires: ['tool-calling-model'], group }) as const;
const search = <const Id extends string>(id: Id) =>
  ({
    id,
    kind: 'read',
    requires: ['tool-calling-model', 'search-consent'],
    group: 'search',
  }) as const;
const save = <const Id extends string>(id: Id) =>
  ({
    id,
    kind: 'action',
    requires: ['tool-calling-model'],
    group: 'save',
  }) as const;

/**
 * The single source of the Conversation tools (#3895, #3938): ID, kind,
 * preconditions, Settings group and copy key. Every tool needs a model that
 * can call it and a search also needs its search consent; nothing else changes
 * the list. Each tool definition takes its ID from here. Whether a request is offered a tool is decided only by
 * `offerConversationTools` from these preconditions; the voice call policy
 * (#1131) and the Settings catalog (#3774) are derived from the same result.
 * Tests pin the declarations to the text and voice builders both ways.
 */
export const conversationToolDeclarations = Object.freeze({
  health: read('local-health-context', 'health'),
  records: read('local-personal-records', 'records'),
  memory: read('local-reviewed-memory', 'memory'),
  documents: read('local-medical-documents', 'records'),
  summaries: read('local-generated-artifacts', 'saved'),
  conversations: read('local-conversation-artifacts', 'saved'),
  research: read('local-research-artifacts', 'saved'),
  recordSource: read('artifact-personal-source', 'records'),
  memorySource: read('artifact-reviewed-memory-source', 'memory'),
  recordingTranscript: read('local-saved-recording-transcript', 'records'),
  web: search('public-web-search'),
  literature: search('europe-pmc-publication-search'),
  ordinaryMemory: save('save-ordinary-conversation-memory'),
  statedMemory: save('save-past-health-history'),
  priorStatement: save('remember-prior-user-statement'),
  currentStatement: save('remember-current-user-statement'),
  answer: save('remember-conversation-answer'),
  dailyReport: save('remember-daily-report'),
  possibilities: save('remember-possibilities-report'),
  healthSummary: save('remember-health-summary'),
  visitQuestions: save('remember-visit-questions'),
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
