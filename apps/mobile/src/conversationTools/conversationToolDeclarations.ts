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
  /** What every model reads about this tool on every route: one short
   * sentence. What only one request needs belongs in a parameter. */
  readonly description: string;
}

export type ConversationToolDeclarations = Readonly<
  Record<string, ConversationToolDeclaration>
>;

const read = <const Id extends string>(
  id: Id,
  group: ConversationToolGroup,
  description: string,
) =>
  ({
    id,
    kind: 'read',
    requires: ['tool-calling-model'],
    group,
    description,
  }) as const;
const search = <const Id extends string>(id: Id, description: string) =>
  ({
    id,
    kind: 'read',
    requires: ['tool-calling-model', 'search-consent'],
    group: 'search',
    description,
  }) as const;
const save = <const Id extends string>(id: Id, description: string) =>
  ({
    id,
    kind: 'action',
    requires: ['tool-calling-model'],
    group: 'save',
    description,
  }) as const;

/**
 * The single source of the Conversation tools (#3895, #3938): ID, kind,
 * preconditions, Settings group, copy key and description. Every tool needs a
 * model that can call it and a search also needs its search consent; nothing
 * else changes the list. Each tool definition takes its ID and description
 * from here. Whether a request is offered a tool is decided only by
 * `offerConversationTools` from these preconditions; the voice call policy
 * (#1131) and the Settings catalog (#3774) are derived from the same result.
 * Tests pin the declarations to the text and voice builders both ways.
 */
export const conversationToolDeclarations = Object.freeze({
  health: read(
    'local-health-context',
    'health',
    'Read imported health data for a period, or all of it without one: medications and doses, measurements, activity, sleep and symptoms.',
  ),
  records: read(
    'local-personal-records',
    'records',
    'Search single local records by words: doses, measurements, symptoms, visits, transcripts and health notes the user wrote.',
  ),
  memory: read(
    'local-reviewed-memory',
    'memory',
    'Search the memories the user saved and reviewed.',
  ),
  documents: read(
    'local-medical-documents',
    'records',
    'Read medical documents the user imported, such as checkup results or scanned reports; when examDateStatus is unknown, say the exam date is unconfirmed.',
  ),
  summaries: read(
    'local-generated-artifacts',
    'saved',
    'Find AI reports saved earlier, such as daily reports, health summaries and disease possibilities; they are not medical facts.',
  ),
  conversations: read(
    'local-conversation-artifacts',
    'saved',
    'Find AI conversations saved earlier; their answers are not medical facts.',
  ),
  research: read(
    'local-research-artifacts',
    'saved',
    'Find public research saved from earlier searches.',
  ),
  recordSource: read(
    'artifact-personal-source',
    'records',
    'Open the original personal record that a saved AI result lists by evidenceId.',
  ),
  memorySource: read(
    'artifact-reviewed-memory-source',
    'memory',
    'Open the original memory that a saved AI result lists by evidenceId.',
  ),
  recordingTranscript: read(
    'local-saved-recording-transcript',
    'records',
    'Read the transcript of one saved recording the user names; when several match, ask the user which one.',
  ),
  web: search(
    'public-web-search',
    'Search the public web for a general health topic.',
  ),
  literature: search(
    'europe-pmc-publication-search',
    'Search Europe PMC for published medical research on a topic.',
  ),
  ordinaryMemory: save(
    'save-ordinary-conversation-memory',
    'Optionally nominate a reply preference or daily routine the user mentions in passing, copied word for word; never when they ask to remember or save something.',
  ),
  statedMemory: save(
    'save-past-health-history',
    'Save past health history when the user asks to remember it, copying one complete message of theirs word for word.',
  ),
  priorStatement: save(
    'remember-prior-user-statement',
    'Use when the user explicitly asks to remember something they said in an earlier message; copy that complete message word for word.',
  ),
  currentStatement: save(
    'remember-current-user-statement',
    'Use when the user explicitly asks to remember a fact, plan, goal or preference stated in this same message; copy that one complete sentence word for word.',
  ),
  answer: save(
    'remember-conversation-answer',
    "Use when the user asks to remember or save the assistant's previous answer; bookmarks that answer, not anything the user said.",
  ),
  dailyReport: save(
    'remember-daily-report',
    'Bookmark the daily report just given when the user asks to save it.',
  ),
  possibilities: save(
    'remember-possibilities-report',
    'Bookmark the disease possibilities report just given when the user asks to save it.',
  ),
  healthSummary: save(
    'remember-health-summary',
    'Bookmark the health summary just given when the user asks to save it.',
  ),
  visitQuestions: save(
    'remember-visit-questions',
    'Bookmark the visit questions just given when the user asks to save them.',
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

/** The one description of each declared tool, by its ID. */
export const conversationToolDescriptions = Object.freeze(
  Object.fromEntries(
    Object.values(conversationToolDeclarations).map(tool => [
      tool.id,
      tool.description,
    ]),
  ) as { readonly [Id in ConversationToolId]: string },
);
