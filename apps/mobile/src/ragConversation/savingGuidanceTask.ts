import type { TaskResponderContract } from '@orot/agent-runtime';
import type { RagConversationRunOptions } from './service';
import type { GroundedRagAnswer } from './task';

type Task = TaskResponderContract<GroundedRagAnswer>;

// Saved work replays the exact text it was sent with, so the guided text has
// its own identity on top of whichever task it extends.
const guided = '-notes';

/** What to keep for later, for every model. It adds no permission: the offered
 * tools, the person's switches and the confirmations decide about each save.
 * The text never varies, so it stays inside a provider's reusable prefix. */
export const savingGuidance =
  "When a save tool is offered and its rules allow it, save what will matter in later conversations: a concern the user is following, a plan, a preference, or something they ask to come back to. The app's settings and confirmations decide whether it is saved.";

export function withSavingGuidance(task: Task): Task {
  return {
    ...task,
    taskVersion: task.taskVersion + guided,
    systemPrompt: `${task.systemPrompt} ${savingGuidance}`,
  };
}

/** The version under the guidance, or undefined for a task sent without it. */
export function versionUnderSavingGuidance(version: string) {
  return version.endsWith(guided)
    ? version.slice(0, -guided.length)
    : undefined;
}

export function restoreUnderSavingGuidance(
  version: string,
  restore: (version: string) => Task | undefined,
): Task | undefined {
  const under = versionUnderSavingGuidance(version);
  const task = under === undefined ? undefined : restore(under);
  return task && withSavingGuidance(task);
}

/** A report has no save of its own, so its prompt stays as it is. */
export function takesSavingGuidance(options: RagConversationRunOptions) {
  return (
    (options.entryIntent ?? 'conversation') === 'conversation' &&
    !options.typedPossibilityReport &&
    !options.explicitPossibilityChoice
  );
}
