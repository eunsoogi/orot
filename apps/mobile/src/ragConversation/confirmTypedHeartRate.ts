import { confirmDialog } from '../ui/confirmDialog';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import type { TypedHeartRateRecipient } from '../aiFeatures/integration/conversationHeartRateModelOwner';
import type { ConversationHeartRateRequest } from '../aiFeatures/integration/conversationHeartRateRequest';

/** Clarify the exact requested records under the already selected text Conversation model. */
export function confirmTypedHeartRate(
  scope: ConversationHeartRateRequest,
  recipient: TypedHeartRateRecipient,
  signal: AbortSignal,
): Promise<boolean> {
  if (
    signal.aborted ||
    (scope.category === 'workout_heart_rate' &&
      scope.view !== 'overview_heart_rate')
  )
    return Promise.resolve(false);
  const label = {
    ordinary_average: 'healthContextCopy.ordinaryHeartRate',
    resting_heart_rate: 'healthContextCopy.restingHeartRate',
    workout_heart_rate: 'healthRecords.workoutHeartRate.associatedSource',
    walking_heart_rate_average: 'healthContextCopy.walkingHeartRate',
  } as const;
  const body =
    t(label[scope.category]) +
    '\n' +
    scope.fromInclusive +
    ' ~ ' +
    scope.toExclusive +
    '\n' +
    t('healthContextCopy.confirmTypedHeartRateExclusive') +
    '\n\n' +
    recipient.modelName +
    ' - ' +
    recipient.recipient +
    '\n' +
    t(
      recipient.remoteProcessing
        ? 'healthContextCopy.confirmTypedHeartRateRemote'
        : 'healthContextCopy.confirmTypedHeartRateLocal',
    );
  return confirmDialog({
    title: t('healthContextCopy.confirmTypedHeartRateTitle'),
    message: body,
    cancelLabel: navigationText.cancel.label,
    confirmLabel: t('healthContextCopy.confirmTypedHeartRateAction'),
    signal,
  });
}
