import { reportReadRejection } from '../conversationTools/healthArgumentCorrection';
import type {
  TaskResponderContract,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { GroundedRagAnswer } from './task';
import { guidedConversationPeriod } from '../conversationTools/guidedHealthPeriod';
import type { RagConversationRunOptions } from './service';
import { freshConversationTask } from './freshConversationTask';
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
export function restoreGuidedLookup(version: string) {
  return [standard, compact, streamed, streamedCompact].find(
    task => task.taskVersion === version,
  );
}

export function guidedLookupTools(
  task: Task,
  tools: readonly EvidenceSearchTool[],
) {
  // Scoped fresh tasks retain the archived guided tool contract in warm and cold runs.
  const scopedBase = /^79:(86|87|88|89):[01]{6}$/u.exec(task.taskVersion)?.[1];
  return restoreGuidedLookup(scopedBase ?? task.taskVersion)
    ? tools.map(guidedConversationPeriod)
    : tools;
}

export function freshGuidedLookup(options: RagConversationRunOptions) {
  const original = conversationTaskForRequest(options);
  const { execution, provider, tools } = options.workflow;
  if (
    execution?.remoteProcessing !== false ||
    !provider?.capabilities.nativeToolIntegerMinimum ||
    provider.capabilities.processing !== 'on-device' ||
    options.photoEvidence?.length ||
    (options.entryIntent !== undefined &&
      options.entryIntent !== 'conversation') ||
    !tools?.some(
      tool =>
        tool.id === 'local-health-context' && tool.nativeToolIntegerMinimum,
    )
  )
    return original;
  if (original === ordinaryEvidenceLookupTask) return streamed;
  if (original === compactEvidenceLookupTask) return streamedCompact;
  if (original === freshConversationTask) return standard;
  return original === freshCompactOrdinaryConversationTask ? compact : original;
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
