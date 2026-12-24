import { routedPossibilityPhotos } from './routedPossibilityPhotoAttestation';
import { withSavedSourceCount } from '../../ragConversation/evidenceSourceCount';
import {
  conversationPossibilityRetention,
  possibilityCommit,
  unsavedPossibilityReply,
} from './conversationPossibilityRetention';
import { storeArchivedConversationRichText } from '../../ragConversation/archivedConversationRichTextLayout';
import { storeArchivedConversationWeightedCards } from '../../ragConversation/archivedConversationWeightedCards';
import { storePairedDetails } from '../../ragConversation/archivedPairedDetailsLayout';
import { storeConversationA2UILayout } from '../../ragConversation/conversationA2UIArchive';
import type { HistoricalDialogueParent } from '../../ragConversation/conversationRetention';
import { observeConversationFinalization as finalize } from '../../ragConversation/conversationFinalizationDiagnostics';
import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import type { ConversationEntryContext } from './conversationIntent';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  createDocumentExcerptRun,
  type ConversationRetentionBridge,
} from './retainDocumentExcerptCoverage';
import { captureConversationSources } from './captureConversationSources';
import { stableJson } from './evidenceUtils';
import { RetainedSourceInvalidError } from './retainedSourceError';
import { healthSourceDependencies } from '../../ragConversation/conversationHealthDeletion';
/** Capture every input before saving; missing lineage never masquerades as a successful write. */
export function createConversationRetentionBridge(input: {
  readonly observer?: RagConversationObserver;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly question: string;
  readonly submittedInput?: import('../../ragConversation/conversationSubmittedInput').ConversationSubmittedInput;
  readonly providerId: string;
  readonly modelId: string;
  readonly entryContext?: ConversationEntryContext;
  readonly priorDialogue?: readonly { question: string; answer: string }[];
  readonly historicalDialogueParents?: readonly HistoricalDialogueParent[];
  readonly priorUserReports?: readonly string[];
  readonly priorDialogueOmitted?: true;
  readonly signal: AbortSignal;
}): ConversationRetentionBridge {
  let references: readonly EvidenceReference[] | undefined;
  const documentExcerpt = createDocumentExcerptRun(input.registry);
  return {
    documentRangeRecovery: documentExcerpt.recovery,
    onValidatedEvidence(value: readonly EvidenceReference[]) {
      references = value;
    },
    async finish(outcome) {
      const retainedPhotos = routedPossibilityPhotos(outcome);
      if (
        outcome.status === 'answer' &&
        (outcome.committedAnswerMemory || outcome.alreadySavedAnswerMemory)
      )
        return { outcome, retained: false };
      const admitted = references;
      if (outcome.status === 'answer' && admitted) {
        // The admitted set also covers validated dialogue inherited from saved turns.
        outcome = {
          ...outcome,
          healthSources: healthSourceDependencies(
            [...admitted, ...outcome.citations].map(
              reference => input.registry.resolve(reference) ?? reference,
            ),
          ),
        };
      }
      if (
        !input.observer?.onRetentionCandidate ||
        outcome.status !== 'answer' ||
        input.signal.aborted
      )
        return { outcome, retained: false };
      // Missing provenance and unsupported generated parents cannot be repaired by retrying a read.
      const retryable = Boolean(
        admitted &&
        !admitted.some(ref => {
          if (ref.sourceKind !== 'generated_artifact') return false;
          const locator = input.registry.resolve(ref)?.locator;
          return (
            !locator ||
            typeof locator !== 'object' ||
            !('type' in locator) ||
            ![
              'symptom_summary',
              'disease_possibilities',
              'conversation_turn',
              'research_publication',
              'research_web_explanation',
            ].includes(String(locator.type))
          );
        }) &&
        outcome.citations.every(citation =>
          admitted.some(ref => stableJson(ref) === stableJson(citation)),
        ),
      );
      const prepare = async (signal: AbortSignal) => {
        if (
          !admitted ||
          outcome.citations.some(
            citation =>
              !admitted.some(ref => stableJson(ref) === stableJson(citation)),
          )
        )
          throw new Error('Complete answer lineage is unavailable.');
        const captured = await finalize('conversation_retention_capture', () =>
          captureConversationSources(
            [...admitted, ...outcome.citations],
            input.registry,
            signal,
            documentExcerpt.current(),
          ),
        );
        const citations = outcome.citations.map(reference =>
          captured.mapping.get(JSON.stringify(reference))!,
        );
        if (citations.some(reference => !reference) || signal.aborted)
          throw new Error('Answer capture was cancelled.');
        const archivedA2UILayout =
          outcome.a2uiPresentation &&
          !outcome.completion &&
          !input.submittedInput &&
          !input.entryContext?.dailyReport &&
          (!input.entryContext ||
            input.entryContext.intent === 'conversation') &&
          !outcome.visitQuestions &&
          citations.length === 0
            ? ((!captured.sources.length &&
              !input.historicalDialogueParents?.length &&
              !input.priorDialogue?.length &&
              !input.priorUserReports?.length
                ? (storePairedDetails(
                    outcome.a2uiPresentation,
                    outcome.answer,
                  ) ??
                  storeArchivedConversationRichText(
                    outcome.a2uiPresentation,
                    outcome.answer,
                  ) ??
                  storeArchivedConversationWeightedCards(
                    outcome.a2uiPresentation,
                    outcome.answer,
                  ))
                : undefined) ??
              storeConversationA2UILayout(
                outcome.a2uiPresentation,
                outcome.answer,
              ))
            : undefined;
        // A shortcut itself is not current user prose. The user's own words can
        // carry a validated span only outside a specific report/visit request.
        const own = isUsersOwnRequest(input.observer);
        const allowAuthoredSpan =
          !input.submittedInput &&
          own &&
          (!input.entryContext ||
            input.entryContext.intent === 'conversation' ||
            (input.entryContext.intent === 'possibilities' &&
              !input.entryContext.typedPossibilityReport &&
              !input.entryContext.appointmentId &&
              !input.entryContext.dailyReport &&
              !input.entryContext.reportRequest));
        return {
          question: input.question,
          ...conversationPossibilityRetention(
            outcome,
            input.question,
            captured.sources,
            citations,
            !input.submittedInput &&
              input.entryContext?.intent === 'possibilities',
            retainedPhotos,
            input.entryContext?.typedPossibilityReport,
          ),
          ...(archivedA2UILayout ? { archivedA2UILayout } : {}),
          ...(input.submittedInput
            ? { submittedInput: input.submittedInput }
            : {}),
          // Only validated final outcomes reach this writer. Storage completion denotes a finished
          // response, not exhaustive topic coverage; actual interruption uses request storage.
          answer: outcome.answer,
          ...(outcome.proactiveMemory === true &&
          !input.submittedInput &&
          (own ||
            (input.observer?.inputOrigin !== 'shortcut' &&
              (!input.entryContext ||
                input.entryContext.intent === 'conversation')))
            ? { proactiveMemory: true as const }
            : {}),
          ...(outcome.replyPreferenceSpan && allowAuthoredSpan
            ? { replyPreferenceSpan: outcome.replyPreferenceSpan }
            : {}),
          ...(outcome.authoredRoutineSpan && allowAuthoredSpan
            ? { authoredRoutineSpan: outcome.authoredRoutineSpan }
            : {}),
          providerId: input.providerId,
          modelId: input.modelId,
          ...(input.entryContext?.intent === 'possibilities'
            ? { entryIntent: 'possibilities' as const }
            : {}),
          ...(input.entryContext?.dailyReport
            ? { dailyReport: input.entryContext.dailyReport }
            : {}),
          ...(input.priorDialogue?.length
            ? { priorDialogue: input.priorDialogue }
            : {}),
          ...(input.historicalDialogueParents?.length
            ? { historicalDialogueParents: input.historicalDialogueParents }
            : {}),
          ...(input.priorUserReports?.length
            ? { priorUserReports: input.priorUserReports }
            : {}),
          ...(input.priorDialogueOmitted
            ? { priorDialogueOmitted: true as const }
            : {}),
          sources: captured.sources,
          citations,
        };
      };
      let candidate: Awaited<ReturnType<typeof prepare>> | undefined;
      try {
        candidate = await prepare(input.signal);
        await input.observer.onRetentionCandidate(candidate, input.signal);
        // A resolved callback means its atomic commit won the cancellation race.
        // The saved distinct source count is display-only for the first answer.
        const saved = withSavedSourceCount(outcome, candidate.citations);
        return {
          outcome: { ...saved, ...possibilityCommit(candidate) },
          retained: true,
        };
      } catch (error) {
        if (!input.signal.aborted) {
          try {
            input.observer.onRetentionFailure?.(
              candidate ||
                !retryable ||
                error instanceof RetainedSourceInvalidError
                ? undefined
                : prepare,
            );
          } catch {
            /* UI observers cannot change the answer. */
          }
        }
      }
      const unsaved = unsavedPossibilityReply(outcome, candidate);
      return { outcome: unsaved, retained: false };
    },
  };
}
