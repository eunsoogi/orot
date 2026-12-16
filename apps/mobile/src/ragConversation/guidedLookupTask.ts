import { reportReadRejection } from '../conversationTools/healthArgumentCorrection';
import type {
  TaskResponderContract,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { GroundedRagAnswer } from './task';
import {
  guidedConversationPeriod,
  supportsGuidedPeriod,
} from '../conversationTools/guidedHealthPeriod';
import type { RagConversationRunOptions } from './service';
import {
  freshConversationTask,
  orderedConversationTask,
} from './freshConversationTask';
import { splitConversationTurn } from './conversationRequestHistory';
import { withVersionedConversationPrompt } from './possibilityClinicalRelevance';
import {
  compactEvidenceLookupTask,
  compactOrdinaryTask,
  conversationTaskForRequest,
  freshCompactOrdinaryConversationTask,
  ordinaryEvidenceLookupTask,
  withStreamedEvidenceLookup,
} from './compactOrdinaryConversation';

type Task = TaskResponderContract<GroundedRagAnswer>;
const standard = withVersionedConversationPrompt(
  freshConversationTask,
  freshConversationTask.systemPrompt
    .replace(
      'Choose a positive day count or an explicit window only for a requested period,',
      'For recent days or weeks copy the user’s quantity and unit directly using period {mode:"duration",recent:{count:N,unit:"days" or "weeks"}}. For fixed dates only use {mode:"dates",fixedDates:{fromInclusive,toExclusive,timeZone}}. Otherwise omit period. Choose summary,',
    )
    .replace(
      'For a requested period, use an explicit time-zone-aware window with inclusive start and exclusive end.',
      'For a duration always use mode "duration" with the requested unit. Never compute date boundaries from the current date. Only named calendar dates need a time-zone-aware window with inclusive start and exclusive end.',
    ),
  '86',
);
const compact = compactOrdinaryTask(standard, '87');
const streamed = withStreamedEvidenceLookup(standard, '88');
const streamedCompact = compactOrdinaryTask(streamed, '89');
const historical = [standard, compact, streamed, streamedCompact];

// Version the period contract independently of the answer and stream layout.
// Reuse each layout's hooks, including its own mandatory lookup instructions.
const prompt = standard.systemPrompt.replace(
  'copy the user’s quantity and unit directly',
  'copy the positive integer count and unit from the question',
);
const shared = withVersionedConversationPrompt(standard, prompt, '86p1');
const sharedStream = withVersionedConversationPrompt(streamed, prompt, '88p1');
const fresh = new Map<Task, Task>([
  [freshConversationTask, shared],
  [freshCompactOrdinaryConversationTask, compactOrdinaryTask(shared, '87p1')],
  [ordinaryEvidenceLookupTask, sharedStream],
  [compactEvidenceLookupTask, compactOrdinaryTask(sharedStream, '89p1')],
]);
export function restoreGuidedLookup(version: string) {
  return [...historical, ...fresh.values(), orderedShared].find(
    task => task.taskVersion === version,
  );
}

export function guidedLookupTools(
  task: Task,
  tools: readonly EvidenceSearchTool[],
  persisted = false,
) {
  const saved = restoreGuidedLookup(task.taskVersion);
  if (!saved) return tools;
  const legacy = historical.includes(saved);
  return tools.map(tool => {
    if (legacy && !tool.nativeToolIntegerMinimum) return tool;
    const guided = guidedConversationPeriod(tool, legacy);
    // The old durable wrapper retained the description and parser, but
    // exposed the flat domain schema and no correction to the provider.
    if (legacy && persisted && guided !== tool)
      return {
        ...tool,
        description: guided.description,
        parseInput: guided.parseInput,
      };
    return guided;
  });
}

const orderedShared = withVersionedConversationPrompt(
  shared,
  shared.systemPrompt,
  '86p1-prefix',
  { splitConversationTurn },
);
const ordered = new Map<Task, Task>([
  [freshConversationTask, orderedConversationTask],
  [shared, orderedShared],
]);

/** Ordering changes only the request layout of the text already selected.
 * A declared wire feature, never a provider name, enables it. */
export function freshGuidedLookup(options: RagConversationRunOptions) {
  const task = guidedTask(options);
  return options.workflow.provider?.capabilities.orderedConversationPrefix &&
    (options.entryIntent ?? 'conversation') === 'conversation' &&
    !options.workflow.photoInput &&
    !options.photoEvidence?.length &&
    !options.targetVisitEvidence &&
    !options.dailyReportEvidence?.length &&
    !options.typedPossibilityReport &&
    !options.explicitPossibilityChoice
    ? (ordered.get(task) ?? task)
    : task;
}

function guidedTask(options: RagConversationRunOptions) {
  const original = conversationTaskForRequest(options);
  const { provider, tools } = options.workflow;
  if (
    !provider?.capabilities.toolCalling ||
    options.photoEvidence?.length ||
    options.workflow.photoInput ||
    (options.entryIntent !== undefined &&
      options.entryIntent !== 'conversation') ||
    !tools?.some(supportsGuidedPeriod)
  )
    return original;
  return fresh.get(original) ?? original;
}

export function guidedReadOptions(
  task: Task,
  workflow: RagConversationRunOptions['workflow'],
) {
  const tools = guidedLookupTools(task, workflow.tools);
  if (tools === workflow.tools) return { tools };
  const observe: NonNullable<typeof workflow.onNativeToolDenial> = code => {
    reportReadRejection(code);
    workflow.onNativeToolDenial?.(code);
  };
  return { tools, onNativeToolDenial: observe };
}
