import { restoreUnderSavingGuidance } from './savingGuidanceTask';
import { restoreGuidedLookup, restorePrefixedLookup } from './guidedLookupTask';
import {
  orderedCompactEvidenceLookupTask,
  orderedEvidenceLookupTask,
  compactEvidenceLookupTask,
  ordinaryEvidenceLookupTask,
  compactOrdinaryConversationTask,
  freshCompactOrdinaryConversationTask,
} from './compactOrdinaryConversation';
import {
  freshConversationTask,
  freshPossibilityEvidenceProseTask,
  freshPossibilityMeasuredEvidenceTask,
} from './freshConversationTask';
import { withLegacyConversationSchema } from './conversationLegacySchema';
import {
  ragConversationTask as currentTask,
  conversationTaskV19,
  conversationTaskV20,
  conversationTaskV21,
  conversationTaskV22,
  conversationTaskV23,
  conversationTaskV24,
  conversationTaskV25,
  conversationTaskV26,
  conversationTaskV27,
  conversationTaskV28,
  conversationTaskV29,
  conversationTaskV30,
  conversationTaskV31,
  conversationTaskSavedLayouts,
  proactiveConversationTaskV16,
  recordFirstConversationTaskV17,
  modelRoutedConversationTaskV18,
  structuredConversationTask,
} from './task';
import { withoutReportTemplate } from './conversationLegacyTemplateMessages';
import { legacyCompletionTask } from './conversationLegacyCompletion';
import { legacyTask as ragConversationTask } from './task';
import { validateInitialConversationResponse } from './initialResponse';

const legacyInitialResponseInstruction =
  'For a direct answer, return the final result without an acknowledgment. When you need a supplied tool, write a brief natural Korean first reply in the tool-call assistant message text that responds to this particular request. Use non-factual conversational support or explain what you intend to look into. Do not copy a canned receipt. Do not answer medical questions, give advice, assert facts about records, expose measurements, or claim any investigation or action already occurred. Do not quote private details. The first reply is provisional, never the final result; continue the same task after tools and return the validated final answer. ';

// Two shipped v9 policies differ by this bounded fallback. Only these known prompts
// may be restored; protected exactInput is still compared in full by the factory.
const publicFallbackInstruction =
  'If optional public web research failed, answer a supported local-record question with completion=partial using only its supplied local evidence, and state that public research was unavailable. Never invent external findings. ';

/** Retain previous tool-preview ordering for either protected v9 policy. New sends
 * use the current version; restoration never creates a new opening or mutates a saved checkpoint. */
export function restoreConversationTask(
  identity: { taskType: string; taskVersion: string },
  exactInput?: string,
): typeof ragConversationTask | undefined {
  if (identity.taskType !== ragConversationTask.taskType) return undefined;
  const guided =
    restoreUnderSavingGuidance(identity.taskVersion, taskVersion =>
      restoreConversationTask({ ...identity, taskVersion }, exactInput),
    ) ??
    restorePrefixedLookup(identity.taskVersion) ??
    restoreGuidedLookup(identity.taskVersion);
  if (guided) return guided;
  if (identity.taskVersion === currentTask.taskVersion) return currentTask;
  // Restore the exact ordering instruction and lookup contract used at send.
  if (identity.taskVersion === orderedEvidenceLookupTask.taskVersion)
    return orderedEvidenceLookupTask;
  if (identity.taskVersion === orderedCompactEvidenceLookupTask.taskVersion)
    return orderedCompactEvidenceLookupTask;
  if (identity.taskVersion === ordinaryEvidenceLookupTask.taskVersion)
    return ordinaryEvidenceLookupTask;
  if (identity.taskVersion === compactEvidenceLookupTask.taskVersion)
    return compactEvidenceLookupTask;
  if (identity.taskVersion === freshPossibilityMeasuredEvidenceTask.taskVersion)
    return freshPossibilityMeasuredEvidenceTask;
  if (identity.taskVersion === freshPossibilityEvidenceProseTask.taskVersion)
    return freshPossibilityEvidenceProseTask;
  if (identity.taskVersion === freshConversationTask.taskVersion)
    return freshConversationTask;
  if (identity.taskVersion === compactOrdinaryConversationTask.taskVersion)
    return compactOrdinaryConversationTask;
  if (identity.taskVersion === freshCompactOrdinaryConversationTask.taskVersion)
    return freshCompactOrdinaryConversationTask;
  if (identity.taskVersion === conversationTaskSavedLayouts.v72.taskVersion)
    return conversationTaskSavedLayouts.v72;
  if (identity.taskVersion === conversationTaskSavedLayouts.v71.taskVersion)
    return conversationTaskSavedLayouts.v71;
  if (identity.taskVersion === conversationTaskSavedLayouts.v70.taskVersion)
    return conversationTaskSavedLayouts.v70;
  if (identity.taskVersion === conversationTaskSavedLayouts.v69.taskVersion)
    return conversationTaskSavedLayouts.v69;
  if (identity.taskVersion === conversationTaskSavedLayouts.v68.taskVersion)
    return conversationTaskSavedLayouts.v68;
  if (identity.taskVersion === conversationTaskSavedLayouts.v67.taskVersion)
    return conversationTaskSavedLayouts.v67;
  if (identity.taskVersion === conversationTaskSavedLayouts.v66.taskVersion)
    return conversationTaskSavedLayouts.v66;
  if (identity.taskVersion === conversationTaskSavedLayouts.v65.taskVersion)
    return conversationTaskSavedLayouts.v65;
  if (identity.taskVersion === conversationTaskSavedLayouts.v64.taskVersion)
    return conversationTaskSavedLayouts.v64;
  if (identity.taskVersion === conversationTaskSavedLayouts.v63.taskVersion)
    return conversationTaskSavedLayouts.v63;
  if (identity.taskVersion === conversationTaskSavedLayouts.v62.taskVersion)
    return conversationTaskSavedLayouts.v62;
  if (identity.taskVersion === conversationTaskSavedLayouts.v61.taskVersion)
    return conversationTaskSavedLayouts.v61;
  if (identity.taskVersion === conversationTaskSavedLayouts.v60.taskVersion)
    return conversationTaskSavedLayouts.v60;
  if (identity.taskVersion === conversationTaskSavedLayouts.v59.taskVersion)
    return conversationTaskSavedLayouts.v59;
  if (identity.taskVersion === conversationTaskSavedLayouts.v58.taskVersion)
    return conversationTaskSavedLayouts.v58;
  if (identity.taskVersion === conversationTaskSavedLayouts.v57.taskVersion)
    return conversationTaskSavedLayouts.v57;
  if (identity.taskVersion === conversationTaskSavedLayouts.v56.taskVersion)
    return conversationTaskSavedLayouts.v56;
  if (identity.taskVersion === conversationTaskSavedLayouts.v55.taskVersion)
    return conversationTaskSavedLayouts.v55;
  if (identity.taskVersion === conversationTaskSavedLayouts.v54.taskVersion)
    return conversationTaskSavedLayouts.v54;
  if (identity.taskVersion === conversationTaskSavedLayouts.v53.taskVersion)
    return conversationTaskSavedLayouts.v53;
  if (identity.taskVersion === conversationTaskSavedLayouts.v52.taskVersion)
    return conversationTaskSavedLayouts.v52;
  if (identity.taskVersion === conversationTaskSavedLayouts.v51.taskVersion)
    return conversationTaskSavedLayouts.v51;
  if (identity.taskVersion === conversationTaskSavedLayouts.v50.taskVersion)
    return conversationTaskSavedLayouts.v50;
  if (identity.taskVersion === conversationTaskSavedLayouts.v49.taskVersion)
    return conversationTaskSavedLayouts.v49;
  if (identity.taskVersion === conversationTaskSavedLayouts.v48.taskVersion)
    return conversationTaskSavedLayouts.v48;
  if (identity.taskVersion === conversationTaskSavedLayouts.v47.taskVersion)
    return conversationTaskSavedLayouts.v47;
  if (identity.taskVersion === conversationTaskSavedLayouts.v46.taskVersion)
    return conversationTaskSavedLayouts.v46;
  if (identity.taskVersion === conversationTaskSavedLayouts.v45.taskVersion)
    return conversationTaskSavedLayouts.v45;
  if (identity.taskVersion === conversationTaskSavedLayouts.v44.taskVersion)
    return conversationTaskSavedLayouts.v44;
  if (identity.taskVersion === conversationTaskSavedLayouts.v43.taskVersion)
    return conversationTaskSavedLayouts.v43;
  if (identity.taskVersion === conversationTaskSavedLayouts.v42.taskVersion)
    return conversationTaskSavedLayouts.v42;
  if (identity.taskVersion === conversationTaskSavedLayouts.v41.taskVersion)
    return conversationTaskSavedLayouts.v41;
  if (identity.taskVersion === conversationTaskSavedLayouts.v40.taskVersion)
    return conversationTaskSavedLayouts.v40;
  if (identity.taskVersion === conversationTaskSavedLayouts.v39.taskVersion)
    return conversationTaskSavedLayouts.v39;
  if (identity.taskVersion === conversationTaskSavedLayouts.v38.taskVersion)
    return conversationTaskSavedLayouts.v38;
  if (identity.taskVersion === conversationTaskSavedLayouts.v37.taskVersion)
    return conversationTaskSavedLayouts.v37;
  if (identity.taskVersion === conversationTaskSavedLayouts.v36.taskVersion)
    return conversationTaskSavedLayouts.v36;
  if (identity.taskVersion === conversationTaskSavedLayouts.v35.taskVersion)
    return conversationTaskSavedLayouts.v35;
  if (identity.taskVersion === conversationTaskSavedLayouts.v34.taskVersion)
    return conversationTaskSavedLayouts.v34;
  if (identity.taskVersion === conversationTaskSavedLayouts.v33.taskVersion)
    return conversationTaskSavedLayouts.v33;
  if (identity.taskVersion === conversationTaskSavedLayouts.v32.taskVersion)
    return conversationTaskSavedLayouts.v32;
  if (identity.taskVersion === conversationTaskV31.taskVersion)
    return conversationTaskV31;
  if (identity.taskVersion === conversationTaskV30.taskVersion)
    return conversationTaskV30;
  if (identity.taskVersion === conversationTaskV29.taskVersion)
    return conversationTaskV29;
  if (identity.taskVersion === conversationTaskV28.taskVersion)
    return conversationTaskV28;
  if (identity.taskVersion === conversationTaskV27.taskVersion)
    return conversationTaskV27;
  if (identity.taskVersion === conversationTaskV26.taskVersion)
    return conversationTaskV26;
  if (identity.taskVersion === conversationTaskV25.taskVersion)
    return conversationTaskV25;
  if (identity.taskVersion === conversationTaskV24.taskVersion)
    return conversationTaskV24;
  if (identity.taskVersion === conversationTaskV23.taskVersion)
    return conversationTaskV23;
  if (identity.taskVersion === conversationTaskV22.taskVersion)
    return conversationTaskV22;
  if (identity.taskVersion === conversationTaskV21.taskVersion)
    return conversationTaskV21;
  if (identity.taskVersion === conversationTaskV20.taskVersion)
    return conversationTaskV20;
  if (identity.taskVersion === conversationTaskV19.taskVersion)
    return conversationTaskV19;
  if (identity.taskVersion === modelRoutedConversationTaskV18.taskVersion)
    return modelRoutedConversationTaskV18;
  if (identity.taskVersion === recordFirstConversationTaskV17.taskVersion)
    return recordFirstConversationTaskV17;
  if (identity.taskVersion === proactiveConversationTaskV16.taskVersion)
    return proactiveConversationTaskV16;
  if (identity.taskVersion === structuredConversationTask.taskVersion)
    return structuredConversationTask;
  if (identity.taskVersion === ragConversationTask.taskVersion)
    return withLegacyConversationSchema(ragConversationTask);
  if (identity.taskVersion === '13')
    return withLegacyConversationSchema({
      ...ragConversationTask,
      taskVersion: '13',
      createMessages: input =>
        withoutReportTemplate(ragConversationTask.createMessages(input)),
    });
  if (identity.taskVersion === '11') {
    const legacy = {
      ...ragConversationTask,
      taskVersion: '11',
      createMessages: (
        input: Parameters<typeof ragConversationTask.createMessages>[0],
      ) => withoutReportTemplate(ragConversationTask.createMessages(input)),
    };
    delete legacy.nativeToolResultMode;
    return withLegacyConversationSchema(legacy);
  }
  if (identity.taskVersion === '10')
    return withLegacyConversationSchema(legacyCompletionTask());
  if (identity.taskVersion !== '9') return undefined;
  const withFallback = {
    ...withLegacyConversationSchema(legacyCompletionTask()),
    taskVersion: '9',
    initialToolResponse: validateInitialConversationResponse,
    reviewInitialToolResponse: true,
    systemPrompt:
      legacyInitialResponseInstruction + legacyCompletionTask().systemPrompt,
  };
  const original: typeof ragConversationTask = {
    ...withFallback,
    systemPrompt: withFallback.systemPrompt.replace(
      publicFallbackInstruction,
      '',
    ),
  };
  delete original.acceptsIncompleteEvidence;
  // Never infer authorization from text. This only selects an allowlisted historic
  // task; the factory's existing exact-input and source/consent gates still apply.
  return !exactInput ||
    exactInput.includes(
      `"systemPrompt":${JSON.stringify(original.systemPrompt)}`,
    )
    ? original
    : withFallback;
}
