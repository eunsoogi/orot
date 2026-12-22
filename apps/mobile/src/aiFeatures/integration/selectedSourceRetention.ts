import { bindSelectedRecordingArchive } from './selectedRecordingArchiveScope';
import { projectSavedArchivedCitations } from '../../ragConversation/savedArchivedCitations';
import { createConversationRetentionBridge } from './conversationRetentionBridge';
import type { SelectedRecordingRunner } from './selectedRecordingConversation';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { requireSelectedAi } from './provider';

export function selectedSourceRetention(
  input: Parameters<SelectedRecordingRunner>[0],
  selected: ReturnType<typeof requireSelectedAi>,
  registry: LocalEvidenceReferenceRegistry,
  protectedCurrent: () => Promise<boolean>,
) {
  const { observer, signal, question } = input;
  let archived:
    | import('../../ragConversation/outcome').CommittedConversationCitations
    | undefined;
  const retention = createConversationRetentionBridge({
    observer: {
      ...observer,
      // A retired ticket can never prepare or re-open a new citation. Once
      // storage owns a materialized candidate, its existing write retry owns it.
      onRetentionFailure: () => observer.onRetentionFailure?.(),
      onRetentionCandidate:
        (observer.selectedLocalFile
          ? undefined
          : observer.onRetentionCandidate) &&
        (async (candidate, saveSignal) => {
          if (saveSignal.aborted || !(await protectedCurrent()))
            throw new Error('Selected recording expired before retention.');
          const committed =
            observer.selectedMaterial || observer.selectedHealthRecords
              ? candidate
              : bindSelectedRecordingArchive(candidate);
          await observer.onRetentionCandidate!(committed, saveSignal);
          const session = observer.retentionSession;
          if (
            session &&
            observer.retentionRequestId &&
            observer.retentionRequestCreatedAt
          )
            archived = {
              target: {
                sessionId: session.id,
                sessionVersion: session.version,
                turnId: observer.retentionRequestId,
                createdAt: observer.retentionRequestCreatedAt,
              },
              citations: projectSavedArchivedCitations(committed.citations),
            };
        }),
    },
    registry,
    question: input.submittedQuestion ?? question,
    providerId: selected.provider.id,
    modelId: selected.modelId,
    signal,
  });
  return { retention, getArchived: () => archived };
}
