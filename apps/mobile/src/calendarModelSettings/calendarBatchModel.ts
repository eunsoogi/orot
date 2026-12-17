import type { ClassificationExecutionServices } from '../medicalAppointments/classificationWorkflow';
import { bindCatalogCalendarBatch } from '../providers/apiKey/closedDecisions/bindCalendarBatch';
import { isCatalogDecisionsModel } from '../providers/apiKey/closedDecisions/identity';

export function calendarBatchModel(
  input: ClassificationExecutionServices,
  operationRunId: string,
) {
  const { provider, modelId, recipient, consent, remoteProcessing } = input;
  if (!isCatalogDecisionsModel(provider.id, modelId))
    return { provider, consent };
  return remoteProcessing
    ? bindCatalogCalendarBatch(provider, consent, operationRunId, recipient)
    : undefined;
}
