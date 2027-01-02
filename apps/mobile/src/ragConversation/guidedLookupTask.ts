import { routedDiseaseNumericTools } from './routedDiseaseNumericTool';
import { usesClosedPossibilityScout } from './routedPossibilityVersions';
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
import { versionUnderSavingGuidance } from './savingGuidanceTask';
import { withVersionedConversationPrompt } from './possibilityClinicalRelevance';
import {
  compactEvidenceLookupTask,
  compactOrdinaryTask,
  conversationTaskForRequest,
  freshCompactOrdinaryConversationTask,
  orderedCompactEvidenceLookupTask,
  orderedEvidenceLookupTask,
  ordinaryEvidenceLookupTask,
  prefixedCompactEvidenceLookupTask,
  prefixedEvidenceLookupTask,
  withStreamedEvidenceLookup,
} from './compactOrdinaryConversation';

import {
  scopedConversationVersion,
  conversationEvidenceIntentVersion,
} from './scopedConversationVersion';

type Task = TaskResponderContract<GroundedRagAnswer>;
/** Keep one exact rewrite for both archived prompts and scoped record fragments. */
export function guidedLookupPrompt(prompt: string) {
  return prompt
    .replace(
      'Choose a positive day count or an explicit window only for a requested period,',
      'For recent days or weeks copy the user’s quantity and unit directly using period {mode:"duration",recent:{count:N,unit:"days" or "weeks"}}. For fixed dates only use {mode:"dates",fixedDates:{fromInclusive,toExclusive,timeZone}}. Otherwise omit period. Choose summary,',
    )
    .replace(
      'For a requested period, use an explicit time-zone-aware window with inclusive start and exclusive end.',
      'For a duration always use mode "duration" with the requested unit. Never compute date boundaries from the current date. Only named calendar dates need a time-zone-aware window with inclusive start and exclusive end.',
    );
}

const standard = withVersionedConversationPrompt(
  freshConversationTask,
  guidedLookupPrompt(freshConversationTask.systemPrompt),
  '86',
);
const compact = compactOrdinaryTask(standard, '87');
const streamed = withStreamedEvidenceLookup(standard, '88');
const streamedCompact = compactOrdinaryTask(streamed, '89');
const ordered = withStreamedEvidenceLookup(standard, '88-ordered');
const orderedCompact = compactOrdinaryTask(ordered, '89-ordered');
// Saved before the shared period correction, so these replay the old tools.
const historical = [
  standard,
  compact,
  streamed,
  streamedCompact,
  ordered,
  orderedCompact,
];

// Version the period contract independently of the answer and stream layout.
// Reuse each layout's hooks, including its own mandatory lookup instructions.
const sharedLookupFragment = (fragment: string) =>
  fragment.replace(
    'copy the user’s quantity and unit directly',
    'copy the positive integer count and unit from the question',
  );
const periodPrompt = (task: Task) => sharedLookupFragment(task.systemPrompt);
const shared = withVersionedConversationPrompt(
  standard,
  periodPrompt(standard),
  '86p1',
);
const sharedStream = withVersionedConversationPrompt(
  streamed,
  periodPrompt(standard),
  '88p1',
);
// An ordered stream that also needs the period correction gets its own
// identity, so neither earlier version changes what it replays.
const orderedShared = withVersionedConversationPrompt(
  ordered,
  periodPrompt(ordered),
  '88-ordered-p1',
);
const orderedSharedCompact = compactOrdinaryTask(
  orderedShared,
  '89-ordered-p1',
);
const fresh = new Map<Task, Task>([
  [freshConversationTask, shared],
  [freshCompactOrdinaryConversationTask, compactOrdinaryTask(shared, '87p1')],
  [ordinaryEvidenceLookupTask, sharedStream],
  [compactEvidenceLookupTask, compactOrdinaryTask(sharedStream, '89p1')],
  [orderedEvidenceLookupTask, orderedShared],
  [orderedCompactEvidenceLookupTask, orderedSharedCompact],
]);
export function restoreGuidedLookup(version: string) {
  return [...historical, ...fresh.values(), ...prefixed.values()].find(
    task => task.taskVersion === version,
  );
}

/** Keep each version's exact record guidance when composing scoped prompts. */
export function scopedGuidedLookupPrompt(version: string) {
  const saved = restoreGuidedLookup(version);
  if (!saved) return;
  return historical.includes(saved)
    ? guidedLookupPrompt
    : (fragment: string) => sharedLookupFragment(guidedLookupPrompt(fragment));
}

export function guidedLookupTools(
  task: Task,
  tools: readonly EvidenceSearchTool[],
  persisted = false,
) {
  // The versioned Disease scout has its own closed schema, not a scoped legacy read.
  if (usesClosedPossibilityScout(task.taskVersion))
    return routedDiseaseNumericTools(task.taskVersion, tools);
  // Saving guidance changes no lookup contract, including a scoped reader.
  const version =
    versionUnderSavingGuidance(task.taskVersion) ?? task.taskVersion;
  const scoped = scopedConversationVersion(
    conversationEvidenceIntentVersion(version)?.base ?? version,
  );
  const saved = restoreGuidedLookup(scoped?.base ?? version);
  if (!saved) return tools;
  const legacy = historical.includes(saved);
  return tools.map(tool => {
    if (legacy && !tool.nativeToolIntegerMinimum) return tool;
    const guided = guidedConversationPeriod(tool, legacy, scoped?.typedNumeric);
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

const prefixShared = withVersionedConversationPrompt(
  shared,
  shared.systemPrompt,
  '86p1-prefix',
  {
    splitConversationTurn,
  },
);
const prefixStream = withVersionedConversationPrompt(
  orderedShared,
  orderedShared.systemPrompt,
  '88-ordered-p1-prefix',
  { splitConversationTurn },
);
// Each selected task maps to a copy with the same text, hooks and history
// policy. Only the request layout and the replay identity change.
const prefixed = new Map<Task, Task>([
  [shared, prefixShared],
  [orderedShared, prefixStream],
  [
    orderedSharedCompact,
    compactOrdinaryTask(prefixStream, '89-ordered-p1-prefix'),
  ],
]);
const prefixedUnguided = new Map<Task, Task>([
  [freshConversationTask, orderedConversationTask],
  [orderedEvidenceLookupTask, prefixedEvidenceLookupTask],
  [orderedCompactEvidenceLookupTask, prefixedCompactEvidenceLookupTask],
]);

/** Restore an unguided task saved in the ordered request layout. */
export function restorePrefixedLookup(version: string) {
  return [...prefixedUnguided.values()].find(
    task => task.taskVersion === version,
  );
}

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
    ? (prefixed.get(task) ?? prefixedUnguided.get(task) ?? task)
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
  if (tools === workflow.tools || usesClosedPossibilityScout(task.taskVersion))
    return { tools };
  const observe: NonNullable<typeof workflow.onNativeToolDenial> = code => {
    reportReadRejection(code);
    workflow.onNativeToolDenial?.(code);
  };
  return { tools, onNativeToolDenial: observe };
}
