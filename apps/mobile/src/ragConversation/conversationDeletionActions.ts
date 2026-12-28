import { Alert } from 'react-native';
import { presentConfirmation } from '../ui/confirmDialog';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import type {
  PreparedSingleAnswerDeletion,
  SingleAnswerDeletionBranch,
  SingleAnswerDeletionOutcome,
} from '../storage/singleAnswerDeletion';
import type {
  PreparedVoiceCallDeletion,
  VoiceCallDeletionOutcome,
} from '../storage/voiceCallDeletion';
import type {
  PreparedResearchDeletion,
  ResearchDeletionOutcome,
} from '../storage/researchArtifactCatalog';
import type {
  PreparedSessionDeletion,
  SessionDeletionOutcome,
} from '../storage/conversationSessionDeletion';

export function singleAnswerConfirmationBody(
  branch: SingleAnswerDeletionBranch,
  visitQuestion = false,
): string {
  if (visitQuestion) {
    return branch === 'plain_preserve_question'
      ? copy.visitQuestionPlainBody
      : copy.visitQuestionTurnWholeBody;
  }
  return branch === 'plain_preserve_question'
    ? copy.answerPlainBody
    : copy.answerTurnWholeBody;
}

function reportOutcome(
  outcome:
    | SingleAnswerDeletionOutcome
    | VoiceCallDeletionOutcome
    | ResearchDeletionOutcome
    | SessionDeletionOutcome,
  fallbackError: string,
  onChanged?: () => void,
) {
  if (outcome === 'active_work') Alert.alert(copy.activeWorkBlocked);
  else if (outcome === 'changed') {
    Alert.alert(copy.scopeChanged);
    onChanged?.();
  } else if (outcome === 'failed') {
    Alert.alert(fallbackError);
  }
}

function presentDestructivePrompt(
  title: string,
  message: string,
  onConfirm: () => Promise<void>,
  onDismiss?: () => void,
) {
  let confirming = false;
  presentConfirmation(
    title,
    message,
    [
      { text: copy.cancel, style: 'cancel', onPress: onDismiss },
      {
        text: copy.confirmDelete,
        style: 'destructive',
        onPress: () => {
          if (confirming) return;
          confirming = true;
          onConfirm().catch(() => {});
        },
      },
    ],
    {
      cancelable: true,
      onDismiss: () => {
        if (!confirming) onDismiss?.();
      },
    },
  );
}

/** Run the full prepare -> confirm -> commit flow for a single answer. */
export async function confirmSingleAnswerDeletion(
  prepare: () => Promise<PreparedSingleAnswerDeletion>,
  onDeleted: () => void,
  onRefresh?: () => void,
  visitQuestion = false,
) {
  const prepared = await prepare();
  if (prepared.status === 'active_work') {
    Alert.alert(copy.activeWorkBlocked);
    return;
  }
  if (prepared.status !== 'ready') {
    Alert.alert(copy.failedMaterial);
    return;
  }
  presentDestructivePrompt(
    copy.answerAction,
    singleAnswerConfirmationBody(prepared.branch, visitQuestion),
    async () => {
      const outcome = await prepared.commit();
      if (outcome === 'deleted') onDeleted();
      else reportOutcome(outcome, copy.failedMaterial, onRefresh);
    },
  );
}

/** Run the full prepare -> confirm -> commit flow for one ended voice call. */
export async function confirmVoiceCallDeletion(
  prepare: () => Promise<PreparedVoiceCallDeletion>,
  onDeleted: () => void,
  onRefresh?: () => void,
) {
  const prepared = await prepare();
  if (prepared.status === 'active_work') {
    Alert.alert(copy.activeWorkBlocked);
    return;
  }
  if (prepared.status !== 'ready') {
    Alert.alert(copy.failedMaterial);
    return;
  }
  presentDestructivePrompt(copy.callAction, copy.callBody, async () => {
    const outcome = await prepared.commit();
    if (outcome === 'deleted') onDeleted();
    else reportOutcome(outcome, copy.failedMaterial, onRefresh);
  });
}

/** Run the full prepare -> confirm -> commit flow for one saved research snapshot. */
export async function confirmResearchArtifactDeletion(
  prepare: () => Promise<PreparedResearchDeletion>,
  onDeleted: () => void,
  onRefresh?: () => void,
) {
  const prepared = await prepare();
  if (prepared.status !== 'ready') {
    Alert.alert(copy.failedMaterial);
    return;
  }
  presentDestructivePrompt(copy.researchAction, copy.researchBody, async () => {
    const outcome = await prepared.commit();
    if (outcome === 'deleted') onDeleted();
    else reportOutcome(outcome, copy.failedMaterial, onRefresh);
  });
}

/** Run the confirmation and commit step for an already previewed session. */
export function confirmPreparedSessionDeletion(
  prepared: Extract<PreparedSessionDeletion, { status: 'ready' }>,
  onDeleted: () => void,
  onRefresh?: () => void,
  onSettled?: () => void,
) {
  presentDestructivePrompt(copy.sessionAction, copy.sessionBody, async () => {
    const outcome = await prepared.commit();
    if (outcome === 'deleted') onDeleted();
    else {
      reportOutcome(outcome, copy.failedConversation(), onRefresh);
      onSettled?.();
    }
  });
}
