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

/** Registered on every common Live call that carries Conversation tools. */
type Registered = 'registered';
/** Registered on a common-tools-v5 call only while the Conversation tab's
 * own search consent for that recipient is on. The query goes to the search
 * recipient under that consent; the Live grant covers only the results. */
type SearchGated = 'registered-with-search-consent';
export type LiveToolState = Registered | SearchGated | LiveToolExclusion;

/** One canonical Conversation tool. Its key in a declaration set is the
 * Settings copy key (`settings.aiTools.tool.<key>.name|description`). */
export interface ConversationToolDeclaration<Id extends string = string> {
  readonly id: Id;
  readonly kind: 'read' | 'action';
  readonly live: LiveToolState;
  readonly group: ConversationToolGroup;
}

export type ConversationToolDeclarations = Readonly<
  Record<string, ConversationToolDeclaration>
>;

const read = <const Id extends string>(
  id: Id,
  group: ConversationToolGroup,
  live: LiveToolState,
) => ({ id, kind: 'read', live, group }) as const;
const action = <const Id extends string>(
  id: Id,
  group: ConversationToolGroup,
  live: LiveToolState,
) => ({ id, kind: 'action', live, group }) as const;

/**
 * The single source of the text Conversation tools (#3895): ID, kind, Live
 * state, Settings group and copy key. Each tool definition takes its ID from
 * here; the Live policy (#1131) and the Settings catalog (#3774) are derived
 * from this order. Tests pin it to the text tool builders both ways and to
 * the Live registration.
 */
export const conversationToolDeclarations = Object.freeze({
  health: read('local-health-context', 'health', 'registered'),
  records: read('local-personal-records', 'records', 'registered'),
  memory: read('local-reviewed-memory', 'memory', 'registered'),
  documents: read('local-medical-documents', 'records', 'registered'),
  summaries: read('local-generated-artifacts', 'saved', 'registered'),
  conversations: read('local-conversation-artifacts', 'saved', 'registered'),
  research: read('local-research-artifacts', 'saved', 'registered'),
  recordSource: read('artifact-personal-source', 'records', 'registered'),
  memorySource: read('artifact-reviewed-memory-source', 'memory', 'registered'),
  recordingTranscript: read(
    'local-saved-recording-transcript',
    'records',
    'composer-prerequisite',
  ),
  heartRate: read('local-typed-heart-rate', 'health', 'composer-prerequisite'),
  web: read('public-web-search', 'search', 'registered-with-search-consent'),
  literature: read(
    'europe-pmc-publication-search',
    'search',
    'registered-with-search-consent',
  ),
  ordinaryMemory: action(
    'save-ordinary-conversation-memory',
    'save',
    'composer-prerequisite',
  ),
  statedMemory: action(
    'save-past-health-history',
    'save',
    'write-action-pending',
  ),
  priorStatement: action(
    'remember-prior-user-statement',
    'save',
    'provider-or-composer-prerequisite',
  ),
  currentStatement: action(
    'remember-current-user-statement',
    'save',
    'provider-or-composer-prerequisite',
  ),
  answer: action(
    'remember-conversation-answer',
    'save',
    'provider-or-composer-prerequisite',
  ),
  dailyReport: action(
    'remember-daily-report',
    'save',
    'provider-or-composer-prerequisite',
  ),
  possibilities: action(
    'remember-possibilities-report',
    'save',
    'provider-or-composer-prerequisite',
  ),
  healthSummary: action(
    'remember-health-summary',
    'save',
    'provider-or-composer-prerequisite',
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
