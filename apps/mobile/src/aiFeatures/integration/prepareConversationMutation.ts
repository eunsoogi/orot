import { isOnDeviceAppDataSelection } from '../../agent/execution/appDataModelAllowlist';
import { conversationMutationExecution } from './conversationMutationExecution';
import {
  bindPreparedAnswerArchive,
  conversationAnswerMemoryAdmission,
} from './conversationAnswerMemoryAdmission';
import { conversationSaveOwner } from './conversationAnswerMemoryProviderOwner';
import { guardConversationHistoryProvider } from './conversationHistoryProviderGuard';
import { generatedSaveRequest } from './conversationSaveAvailability';

type Input = Parameters<typeof conversationMutationExecution>[0];

/** A composer can see the existing opaque action only while the
 * already visible archive and selected provider are independently current. */
export async function prepareConversationMutation(
  signal: AbortSignal,
  unprepared: Input,
) {
  const { selected } = unprepared;
  const observer = await protectedColdPossibilityObserver(unprepared, signal);
  // Unlike the existing narrow tool, never tell the model to nominate a broad
  // note before this exact composer has a current separately enrolled grant.
  const context =
    typeof unprepared.remoteMemory === 'object'
      ? unprepared.remoteMemory
      : undefined;
  const allowMixedLocalNote =
    isOnDeviceAppDataSelection(selected) &&
    unprepared.remoteMemory !== false &&
    !unprepared.photo &&
    !observer?.selectedRecordingTranscript &&
    !observer?.protectedLocalInput &&
    !observer?.memoryCommand &&
    !observer?.expectedVoiceSelection &&
    (!context ||
      (!context.dailyReport &&
        !context.appointmentId &&
        !context.directDailyReportRequest &&
        !context.typedPossibilityReport &&
        (context.intent === 'conversation' ||
          (context.intent === 'possibilities' && !context.reportRequest))));
  const standingAuthoredNote =
    !signal.aborted &&
    (await observer
      ?.hasStandingAuthoredNote?.(allowMixedLocalNote)
      .catch(() => false)) === true;
  const visitAdmission =
    !signal.aborted &&
    observer?.visitQuestionsBookmark?.current() &&
    generatedSaveRequest(observer) &&
    conversationSaveOwner(selected, observer)
      ? await observer.visitQuestionsBookmark
          .captureLinkAdmission()
          .catch(() => undefined)
      : undefined;
  const input = {
    ...unprepared,
    observer,
    standingAuthoredNote: standingAuthoredNote && !signal.aborted,
    ...(visitAdmission?.isCurrent() && !signal.aborted
      ? { visitQuestionsLinkAdmission: visitAdmission }
      : {}),
  };
  const target = observer?.archivedAnswerMemoryTarget;
  if (
    !observer ||
    !target ||
    signal.aborted ||
    !generatedSaveRequest(observer) ||
    observer.photoInput ||
    observer.selectedRecordingTranscript ||
    !observer.confirmHistorySave ||
    !observer.retentionRequestId ||
    !observer.retentionSession ||
    !input.baseExecution.execution.operationRunId ||
    !input.data.openConversationArtifactStorage
  ) {
    return conversationMutationExecution(input);
  }
  const owner = conversationSaveOwner(selected, observer);
  if (!owner || !target.current()) return conversationMutationExecution(input);

  const guard = conversationAnswerMemoryAdmission(owner, target, signal);
  let retained = false;
  try {
    if (!(await guard.recheck()) || !guard.isCurrent())
      return conversationMutationExecution(input);
    const mutation = conversationMutationExecution({
      ...input,
      observer: {
        ...observer,
        archivedAnswerMemoryTarget: bindPreparedAnswerArchive(
          target,
          owner,
          guard.isCurrent,
        ),
      },
    });
    if (mutation.missingTarget) return mutation;
    retained = true;
    return {
      ...mutation,
      execution: {
        ...mutation.execution,
        provider: guardConversationHistoryProvider(
          mutation.execution.provider,
          async () => (await guard.recheck()) && guard.isCurrent(),
        ),
      },
      disposeAnswerMemory() {
        try {
          mutation.disposeAnswerMemory();
        } finally {
          guard.dispose();
        }
      },
    };
  } finally {
    if (!retained) guard.dispose();
  }
}

/** A displayed archive row identifies the candidate only. Do not advertise
 * even the opaque action until the exact original and sources can be reopened. */
async function protectedColdPossibilityObserver(
  input: Input,
  signal: AbortSignal,
): Promise<Input['observer']> {
  const observer = input.observer;
  const candidate = observer?.possibilityBookmark;
  if (!observer || !candidate?.requiresOriginalProof) return observer;
  const { selected } = input;
  const owner = conversationSaveOwner(selected, observer);
  const expected = observer.expectedConversationModel;
  const current = () =>
    !signal.aborted &&
    candidate.current() &&
    owner?.current() === true &&
    (!expected ||
      (expected.providerId === selected.selection.providerId &&
        expected.modelId === selected.selection.modelId &&
        expected.isCurrent?.() !== false));
  const protectedCandidate = {
    ...candidate,
    current,
    confirmProtected: async () =>
      current() && (await candidate.confirmProtected()) && current(),
  };
  try {
    const lease = observer.retentionSession;
    if (
      current() &&
      lease?.id === candidate.lease.id &&
      lease.version === candidate.lease.version &&
      selected.provider.id === selected.selection.providerId &&
      selected.modelId === selected.selection.modelId &&
      (await owner?.recheck(signal)) &&
      current() &&
      generatedSaveRequest(observer) &&
      !observer.photoInput &&
      !observer.selectedRecordingTranscript
    ) {
      const storage = await input.data.openConversationArtifactStorage?.();
      if (
        current() &&
        (await storage?.readPossibilityOriginal(protectedCandidate)) &&
        current()
      )
        return { ...observer, possibilityBookmark: protectedCandidate };
    }
  } catch {
    // Failed source/owner checks never widen a cold display marker.
  }
  return { ...observer, possibilityBookmark: undefined };
}
