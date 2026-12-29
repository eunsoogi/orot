import { bindSelectedRecordingArchive } from './selectedRecordingArchiveScope';
import { projectSavedArchivedCitations } from '../../ragConversation/savedArchivedCitations';
import { createConversationRetentionBridge } from './conversationRetentionBridge';
import type { ConversationRetentionBridge } from './retainDocumentExcerptCoverage';
import { selectedFileRetention } from './selectedFileRetention';
import type { SelectedRecordingRunner } from './selectedRecordingConversation';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { requireSelectedAi } from './provider';
import type { CommittedConversationCitations } from '../../ragConversation/outcome';

export function selectedSourceRetention(
  input: Parameters<SelectedRecordingRunner>[0],
  selected: ReturnType<typeof requireSelectedAi>,
  registry: LocalEvidenceReferenceRegistry,
  protectedCurrent: () => Promise<boolean>,
): {
  readonly retention: ConversationRetentionBridge;
  readonly getArchived: () => CommittedConversationCitations | undefined;
} {
  const { observer, signal, question } = input;
  const model = { providerId: selected.provider.id, modelId: selected.modelId };
  const file = observer.selectedLocalFile;
  if (file)
    return {
      retention: selectedFileRetention({
        observer,
        file,
        registry,
        question,
        ...model,
        signal,
        protectedCurrent,
      }),
      getArchived: () => undefined,
    };
  let archived: CommittedConversationCitations | undefined;
  const retention = createConversationRetentionBridge({
    observer: {
      ...observer,
      // A retired ticket can never prepare or re-open a new citation. Once
      // storage owns a materialized candidate, its existing write retry owns it.
      onRetentionFailure: () => observer.onRetentionFailure?.(),
      onRetentionCandidate:
        observer.onRetentionCandidate &&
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
    question,
    ...model,
    signal,
  });
  return { retention, getArchived: () => archived };
}
