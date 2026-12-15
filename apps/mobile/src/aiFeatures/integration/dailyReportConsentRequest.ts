import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { SelectedAiResolution } from './provider';
import { mealRecordPermissionFor } from '../../agent/execution/conversationSettingsPermissions';

/** The daily report scope a meal row extends, before any dispatch. */
export const dailyReportBaseScope = (calendar: boolean) => ({
  purpose: 'daily_report',
  dataCategories: ['health_records', ...(calendar ? ['calendar_plans'] : [])],
  policyVersion: calendar
    ? 'daily-report-calendar-analysis-v2'
    : 'daily-report-analysis-v2',
});

/** A meal fact moves the request to the exact meal row of the same scope. */
function dailyReportScope(inputs: {
  includesSystemCalendar?: boolean;
  includesMeals?: boolean;
}) {
  const base = dailyReportBaseScope(inputs.includesSystemCalendar === true);
  const meal = inputs.includesMeals ? mealRecordPermissionFor(base) : undefined;
  if (inputs.includesMeals && !meal) throw new Error('Unknown meal scope.');
  return meal
    ? {
        purpose: meal.purpose,
        dataCategories: [...meal.dataCategories],
        policyVersion: meal.policyVersion,
      }
    : base;
}

/** Preserve one exact request identity through approval and the final dispatch fence. */
export function dailyReportConsentRequest(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  runId: string,
  inputs: { includesSystemCalendar?: boolean; includesMeals?: boolean },
  payload: LanguageModelRequest,
  signal: AbortSignal,
): OutboundProcessingRequest {
  return {
    operationRunId: runId,
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: selected.recipient,
    // Local inference never opens a remote authorization witness at dispatch.
    remoteProcessing: selected.remoteProcessing,
    consentScope: dailyReportScope(inputs),
    allowedScope: { sourceKinds: ['personal_record'] },
    payload,
    signal,
  };
}
