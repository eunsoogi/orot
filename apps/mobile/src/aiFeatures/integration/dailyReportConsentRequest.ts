import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { SelectedAiResolution } from './provider';
import {
  DAILY_REPORT_EXTENDED_CATEGORIES,
  DAILY_REPORT_EXTENDED_SOURCE_KINDS,
  withMealRecordScope,
} from '../../agent/execution/conversationSettingsPermissions';
import { supportsSettingsConsentScope } from '../../agent/execution/settingsConsentAuthorization';

/** The daily report scope a meal row extends, before any dispatch. */
export const dailyReportBaseScope = (
  calendar: boolean,
  extendedReadConsent = false,
) => ({
  purpose: 'daily_report',
  dataCategories: [
    ...(extendedReadConsent
      ? DAILY_REPORT_EXTENDED_CATEGORIES
      : (['health_records'] as const)),
    ...(calendar ? ['calendar_plans'] : []),
  ],
  policyVersion: extendedReadConsent
    ? calendar
      ? 'daily-report-calendar-analysis-v3'
      : 'daily-report-analysis-v3'
    : calendar
      ? 'daily-report-calendar-analysis-v2'
      : 'daily-report-analysis-v2',
});

/** A meal fact moves the request to the exact meal row of the same scope. */
export function dailyReportScope(inputs: {
  includesSystemCalendar?: boolean;
  includesMeals?: boolean;
  extendedReadConsent?: boolean;
}) {
  return withMealRecordScope(
    dailyReportBaseScope(
      inputs.includesSystemCalendar === true,
      inputs.extendedReadConsent === true,
    ),
    inputs.includesMeals === true,
  );
}

/** Preserve one exact request identity through approval and the final dispatch fence. */
export function dailyReportConsentRequest(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  runId: string,
  inputs: {
    includesSystemCalendar?: boolean;
    includesMeals?: boolean;
    extendedReadConsent?: boolean;
  },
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

/** Read-only check of whether the active consent covers the wider v3 Daily Summary scope. */
export function hasDailyReportExtendedConsent(
  consent: ExecutionConsentPort,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  runId: string,
  inputs: { includesSystemCalendar: boolean; includesMeals: boolean },
  signal: AbortSignal,
): Promise<boolean> {
  return supportsSettingsConsentScope(consent, {
    operationRunId: runId,
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: selected.recipient,
    remoteProcessing: selected.remoteProcessing,
    consentScope: dailyReportScope({ ...inputs, extendedReadConsent: true }),
    allowedScope: { sourceKinds: [...DAILY_REPORT_EXTENDED_SOURCE_KINDS] },
    signal,
  });
}
