import { rememberRoutedPossibilityPhotos } from './routedPossibilityPhotoAttestation';
import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
import { appendConversationAppNotice } from '../../ragConversation/conversationA2UIAppNotices';
import { conversationWorkflowContext } from '../../ragConversation/conversationWorkflowContext';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { runRagConversationTurn } from '../../ragConversation/service';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';
import { consentWithPhotoGrant } from '../../healthEvidence/conversationPhotoAnalysis';
import { runWithDiseaseConversationPhotos } from './diseaseConversationEvidence';
import { t } from '../../i18n';

type Runner = typeof runRagConversationTurn;

/**
 * A disease possibility report requested in Conversation runs the
 * earlier-photo step first. It applies only when the turn would run the routed
 * report: a turn with a newly attached photo is a photo-reading turn, never a
 * report, so it starts no earlier-photo step and cannot be used to send the
 * same or older photos twice. Observations reach the model only as
 * `conversationPhotoContext`, which is not evidence and cannot be cited.
 * Omission and meal lines are app-written after the answer is admitted.
 */
export function routedDiseaseConversationPhotos(
  main: Runner,
  selected: PhotoSelection,
  signal: AbortSignal,
  now?: () => string,
  resolveImages?: () => Promise<PhotoSelection>,
): Runner {
  return (options, invocation) => {
    if (
      options.photoEvidence?.length ||
      options.workflow.photoInput ||
      !requestsRoutedPossibilityReport({
        context: conversationWorkflowContext(options),
      })
    )
      return main(options, invocation);
    return runWithDiseaseConversationPhotos<RagConversationOutcome>({
      selected,
      signal,
      now,
      resolveImages,
      run: async (photos, notices, usedPhotos, maySend) => {
        const outcome = await main(
          photos.length
            ? {
                ...options,
                conversationPhotoContext: photos,
                workflow: {
                  ...options.workflow,
                  consent: consentWithPhotoGrant(
                    options.workflow.consent,
                    maySend,
                  ),
                },
              }
            : options,
          invocation,
        );
        // The report lists the photos it used as an app-written line too.
        return outcome.status === 'answer'
          ? [
              ...usedPhotos.map(line =>
                t('evidenceSource.usedConversationPhotos', { line }),
              ),
              ...notices,
            ].reduce(appendConversationAppNotice, outcome)
          : outcome;
      },
      withOwnedPhotoSources: rememberRoutedPossibilityPhotos,
    });
  };
}
