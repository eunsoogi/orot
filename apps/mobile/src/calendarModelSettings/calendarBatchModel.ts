import type { ClassificationExecutionServices } from '../medicalAppointments/classificationWorkflow';
import { bindGeminiCalendarBatch } from '../providers/geminiDecisions/bindGeminiCalendarBatch';
import { isGeminiDecisionsModel } from '../providers/geminiDecisions/geminiDecisionsIdentity';

export function calendarBatchModel(
  input: ClassificationExecutionServices,
  operationRunId: string,
) {
  const { provider, modelId, recipient, consent, remoteProcessing } = input;
  if (!isGeminiDecisionsModel(provider.id, modelId))
    return { provider, consent };
  return remoteProcessing
    ? bindGeminiCalendarBatch(provider, consent, operationRunId, recipient)
    : undefined;
}
