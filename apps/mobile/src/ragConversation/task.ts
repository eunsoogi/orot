import { localConversationMemoryScope } from '../memory/authoredRoutineMemory';
import { historicalRecordFirstResponsePrompt } from '../agent/execution/recordFirstResponsePrompt';
import {
  requestsRoutedPossibilityReport,
  withStructuredPossibilityReport,
} from './structuredPossibilityReport';
import { validateConversationResult } from './conversationResultValidation';
import { acceptsLocalPublicSearchFallback } from './publicSearchFallback';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';
import type {
  EvidenceBatch,
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { LocalClaimAnswer } from './localEvidenceClaims';
import {
  conversationResultSchema,
  selectConversationResultSchema,
} from './literatureSchema';
import type { LiteratureIdentity } from './literatureCitationBinding';
import { appointmentState, isObject } from './taskHistory';
import { isEvidenceIndependentConversation } from './literatureIntent';
import { conversationTaskInput } from './conversationEntryContext';
import { conversationRequestHistory } from './conversationRequestHistory';
import {
  historicalConversationInstructions,
  conversationAnswerRequirements,
  conversationTemporalRequirements,
} from './conversationInstructionBlocks';
import {
  conversationA2UIPresentationSchema,
  allowsOrdinaryA2UI,
  admitConversationA2UIPresentation,
} from './conversationA2UIPresentation';
import type { ConversationA2UINode } from './conversationA2UI';
import type { ConversationA2UILocalDraft } from './conversationA2UILocalDraft';
import { versionedConversationA2UITasks } from './conversationA2UIFrameSequence';
import { withProactiveMemory } from './proactiveConversationMemory';
import { versionedConversationMemoryTasks } from './versionedConversationMemoryTasks';
export interface RagConversationMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}
export interface GroundedRagAnswer extends LocalClaimAnswer {
  readonly answer: string;
  readonly proactiveMemory?: true;
  readonly replyPreferenceSpan?: string;
  readonly authoredRoutineSpan?: string;
  readonly a2uiPresentation?: ConversationA2UINode;
  readonly a2uiLocalDraft?: ConversationA2UILocalDraft;
  /** Omitted legacy values remain grounded; only explicit social/clarifying replies need no sources. */
  readonly answerKind?: 'grounded' | 'conversation' | 'prior_output';
  readonly literatureReferences?: readonly LiteratureIdentity[];
}
/** Distinguishes dialogue from claims needing current sources; history is context only.
 * Publish prose only after complete-response validation. Tool progress has its own observer.
 * This v14 base also reconstructs protected legacy checkpoints without new formatting contracts. */
export const legacyTask: TaskResponderContract<GroundedRagAnswer> = {
  taskType: 'grounded_rag_conversation',
  // The live send boundary owns the reviewed opening; never spend another preview call during tools.
  taskVersion: '14',
  // Preserve tool identity and coverage without duplicating createMessages evidence.
  nativeToolResultMode: 'evidence_references',
  allowBoundedExternalEvidence: true,
  acceptsIncompleteEvidence: acceptsLocalPublicSearchFallback,
  allowRankedLocalEvidence: true,
  allowPagedGeneratedArtifacts: true,
  // Only the observed envelope-shape error permits one budgeted correction; normal citation validation still applies.
  correctionInstructionForInvalidEnvelope(reason) {
    if (
      reason !== 'The task responder returned an invalid envelope: citations.'
    )
      return undefined;
    return 'Return the complete result envelope with citations as an array of exact current evidenceId strings used in the answer. Use each ID at most once and do not invent references. Preserve only facts supported by the supplied evidence; an evidence-independent conversation has an empty citations array.';
  },
  isEvidenceIndependentResult: isEvidenceIndependentConversation,
  systemPrompt: historicalConversationInstructions,
  resultSchema: conversationResultSchema as JsonObject,
  createResultSchema: selectConversationResultSchema,
  // Keep the guided provider stream observer active without projecting provisional text.
  projectStreamedText: () => undefined,
  createMessages(input: TaskResponderInput): readonly LanguageModelMessage[] {
    return [
      {
        role: 'user',
        content: JSON.stringify({
          ...conversationTaskInput(
            input.request,
            input.context,
            input.evidence.items,
          ),
          answerRequirements: conversationAnswerRequirements,
          temporalRequirements: conversationTemporalRequirements,
          ...conversationRequestHistory(input.context),
          priorDialogueOmitted:
            isObject(input.context) &&
            input.context.priorDialogueOmitted === true,
          // The runtime restores full references locally; generation needs content and citation IDs only.
          evidence: input.evidence.items.map(item => ({
            evidenceId: item.evidenceId,
            sourceKind: item.sourceKind,
            ...(item.sourceKind === 'external_medical' ||
            (item.sourceKind === 'personal_record' &&
              input.evidence.items.some(
                source =>
                  source.sourceKind === 'external_medical' &&
                  source.sourceId === 'europe-pmc',
              ))
              ? {
                  sourceRevision: item.sourceRevision,
                  evidenceRevision: item.evidenceRevision,
                }
              : {}),
            effectiveTime: item.effectiveTime,
            reviewState: item.reviewState,
            content: item.content,
            ...(appointmentState(item.content)
              ? { eventState: appointmentState(item.content) }
              : {}),
          })),
          coverage: input.evidence.coverage,
          conflicts: input.evidence.conflicts,
        }),
      },
    ];
  },
  validateResult: validateConversationResult,
};
export interface RagConversationCurrentEvidence {
  readonly batch: EvidenceBatch;
  readonly chunks: readonly import('@orot/rag').EvidenceChunk[];
}
export const structuredConversationTask =
  withStructuredPossibilityReport(legacyTask);
export const proactiveConversationTaskV16 = withProactiveMemory(
  structuredConversationTask,
);
// Prompt text is part of protected execution identity, not a migration of prior turns.
export const recordFirstConversationTaskV17 = {
  ...proactiveConversationTaskV16,
  taskVersion: '17',
  systemPrompt: `${historicalRecordFirstResponsePrompt} ${proactiveConversationTaskV16.systemPrompt}`,
};
const routedStructuredTask = withStructuredPossibilityReport(
  legacyTask,
  requestsRoutedPossibilityReport,
);
const modelRoutedConversationTask = withProactiveMemory(routedStructuredTask);
export const modelRoutedConversationTaskV18 = {
  ...modelRoutedConversationTask,
  taskVersion: '18',
  systemPrompt: `${historicalRecordFirstResponsePrompt} ${modelRoutedConversationTask.systemPrompt}`,
};
// Preserve the shipped v18 template contract for exact checkpoints. Only fresh
// v19 turns can propose the separately enrolled authored-routine statement.
export const conversationTaskV19 = {
  ...withProactiveMemory(
    routedStructuredTask,
    value => localConversationMemoryScope(value) !== undefined,
  ),
  taskVersion: '19',
  systemPrompt: modelRoutedConversationTaskV18.systemPrompt,
};
/** The optional layout cannot change evidence decisions or legacy checkpoints. */
export const conversationTaskV20: TaskResponderContract<GroundedRagAnswer> = {
  ...conversationTaskV19,
  taskVersion: '20',
  createResultSchema(input) {
    const schema = conversationTaskV19.createResultSchema!(input);
    if (!allowsOrdinaryA2UI(input)) return schema;
    const properties = isObject(schema.properties) ? schema.properties : {};
    return {
      ...schema,
      properties: { ...properties, a2ui: conversationA2UIPresentationSchema },
    };
  },
  validateResult(value, input) {
    if (!isObject(value) || !('a2ui' in value))
      return conversationTaskV19.validateResult(value, input);
    const { a2ui, ...answer } = value;
    const validated = conversationTaskV19.validateResult(answer, input);
    if (
      validated.status !== 'valid' ||
      validated.value.answerKind !== 'conversation' ||
      !allowsOrdinaryA2UI(input)
    )
      return validated;
    const root = admitConversationA2UIPresentation(
      a2ui,
      validated.value.answer,
    );
    return root
      ? { ...validated, value: { ...validated.value, a2uiPresentation: root } }
      : validated;
  },
};
export const {
  conversationTaskV21,
  conversationTaskV22,
  conversationTaskV23,
  ragConversationTask: conversationTaskV24,
  weightedTask,
  horizontalListTask,
  alignedVerticalListTask,
} = versionedConversationA2UITasks(conversationTaskV20, allowsOrdinaryA2UI);
export const {
  conversationTaskV25,
  conversationTaskV26,
  conversationTaskV27,
  conversationTaskV28,
  conversationTaskV29,
  conversationTaskV30,
  conversationTaskV31,
  conversationTaskSavedLayouts,
  ragConversationTask,
} = versionedConversationMemoryTasks(
  conversationTaskV24,
  weightedTask,
  horizontalListTask,
  alignedVerticalListTask,
  allowsOrdinaryA2UI,
);
