import type {
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  conversationToolDeclarations,
  type ConversationToolCopyKey,
} from './conversationToolDeclarations';

export type DeclaredResultTool = NonNullable<
  MultiAgentWorkflowOptions['declaredResultTools']
>[number];

/**
 * What each declared tool answers when the request gives it nothing to act on
 * (#3937 principle 3). The model reads the code and says so in its own words,
 * so a code names the missing target and never a route or a setting. Tools
 * missing here always have something to act on: their own local store.
 */
export const nothingToActOnReasons = Object.freeze({
  health: 'no_imported_health_source',
  summaries: 'no_saved_result_catalog',
  conversations: 'no_saved_conversation_catalog',
  research: 'no_saved_research_catalog',
  recordSource: 'no_saved_result_to_follow',
  memorySource: 'no_saved_result_to_follow',
  recordingTranscript: 'no_recording_selected',
  web: 'no_search_for_this_request',
  literature: 'no_search_for_this_request',
  ordinaryMemory: 'no_user_statement_to_save',
  statedMemory: 'no_health_statement_to_save',
  priorStatement: 'no_earlier_statement_to_save',
  currentStatement: 'no_current_statement_to_save',
  answer: 'no_answer_to_save_yet',
  dailyReport: 'no_saved_daily_report_to_bookmark',
  possibilities: 'no_saved_possibility_report_to_bookmark',
  healthSummary: 'no_saved_health_summary_to_bookmark',
  visitQuestions: 'no_saved_visit_questions_to_bookmark',
} as const satisfies Partial<Record<ConversationToolCopyKey, string>>);

const reasonById = new Map<string, string>(
  Object.entries(nothingToActOnReasons).map(([key, reason]) => [
    conversationToolDeclarations[key as ConversationToolCopyKey].id,
    reason,
  ]),
);

/** What a read answers when the request's consent does not cover it. The
 * result names no route, setting or prompt: consent is not asked again here. */
export const outsideConsent = Object.freeze({
  status: 'outside_consent',
} as const);

/** The reads that every request offers whatever its consent covers. A search
 * is not one of them: without search consent it is not offered at all. */
const readsByConsent = new Set<string>(
  Object.values(conversationToolDeclarations)
    .filter(
      ({ kind, requires }) =>
        kind === 'read' &&
        !(requires as readonly string[]).includes('search-consent'),
    )
    .map(({ id }) => id),
);

export type ModelFacingTool = Pick<
  EvidenceSearchTool,
  | 'id'
  | 'description'
  | 'inputSchema'
  | 'nativeToolInputSchema'
  | 'nativeToolIntegerMinimum'
>;

/**
 * The same tool as the model sees it anywhere else, without its handler. Only
 * the model-facing fields are copied, so no read, save or confirmation can
 * run.
 */
function withDeclaredResult(
  tool: ModelFacingTool,
  result: DeclaredResultTool['result'],
): DeclaredResultTool {
  const { id, description, inputSchema } = tool;
  return Object.freeze({
    id,
    description,
    inputSchema,
    ...(tool.nativeToolInputSchema && {
      nativeToolInputSchema: tool.nativeToolInputSchema,
    }),
    ...(tool.nativeToolIntegerMinimum && {
      nativeToolIntegerMinimum: tool.nativeToolIntegerMinimum,
    }),
    result,
  });
}

/** Undefined for a tool that declares no "nothing to act on" result. */
export function toolWithNothingToActOn(
  tool: ModelFacingTool,
): DeclaredResultTool | undefined {
  const reason = reasonById.get(tool.id);
  return reason
    ? withDeclaredResult(
        tool,
        Object.freeze({ status: 'nothing_to_act_on', reason } as const),
      )
    : undefined;
}

/** Undefined for a save or a search: neither depends on a read consent. */
export function readOutsideConsent(
  tool: ModelFacingTool,
): DeclaredResultTool | undefined {
  return readsByConsent.has(tool.id)
    ? withDeclaredResult(tool, outsideConsent)
    : undefined;
}
