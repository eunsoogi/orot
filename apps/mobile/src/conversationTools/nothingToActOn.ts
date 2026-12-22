import type {
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  conversationToolDeclarations,
  type ConversationToolCopyKey,
} from './conversationToolDeclarations';

export type ToolWithoutTarget = NonNullable<
  MultiAgentWorkflowOptions['toolsWithoutTarget']
>[number];

/**
 * What each declared tool answers when the request gives it nothing to act on
 * (#3937 principle 3). The model reads the code and says so in its own words,
 * so a code names the missing target and never a route or a setting. Tools
 * missing here always have something to act on: their own local store, or a
 * search the user consented to.
 */
export const nothingToActOnReasons = Object.freeze({
  health: 'no_imported_health_source',
  summaries: 'no_saved_result_catalog',
  conversations: 'no_saved_conversation_catalog',
  research: 'no_saved_research_catalog',
  recordSource: 'no_saved_result_to_follow',
  memorySource: 'no_saved_result_to_follow',
  recordingTranscript: 'no_recording_selected',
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

/**
 * The same tool as the model sees it anywhere else, without its handler. Only
 * the model-facing fields are copied, so no read, save or confirmation can
 * run. Undefined for a tool that declares no such result.
 */
export function toolWithoutTarget(
  tool: Pick<
    EvidenceSearchTool,
    | 'id'
    | 'description'
    | 'inputSchema'
    | 'nativeToolInputSchema'
    | 'nativeToolIntegerMinimum'
  >,
): ToolWithoutTarget | undefined {
  const reason = reasonById.get(tool.id);
  if (!reason) return undefined;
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
    result: Object.freeze({ status: 'nothing_to_act_on', reason } as const),
  });
}
