import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import type { HealthContextScope } from '../../healthEvidence/healthContext/scope';
import {
  projectHealthContext,
  type HealthContextDetail,
} from '../../healthEvidence/healthContext/projection';
import { unavailableNumericFacts } from '../../healthEvidence/healthContext/numericRequest';
import type { HealthNumericRequests } from '../../healthEvidence/healthContext/numericProjection';
import { compactReportToolFacts } from '../../healthEvidence/healthContext/reportToolProjection';
import {
  healthMaterialLimitations,
  healthMaterialMeaning,
} from '../../healthEvidence/healthContext/materialMeaning';
import { readableMaterialText } from './materialValues';
import { isImmutableReportSnapshot } from '../../healthEvidence/healthContext/committedReportScope';
const summaryContent = new WeakMap<
  HealthContextReport,
  { topic: HealthContextScope['topic']; content: string }
>();

/** The typed values of a period, for the checks of this app. */
export function healthContextValues(
  scope: HealthContextScope,
  report: HealthContextReport,
  detail: HealthContextDetail = 'summary',
  compactReport = false,
  numeric?: HealthNumericRequests,
) {
  // Restoring aliases and reviewing saved prose use the same summary. Share
  // that pure projection only for an immutable report, never source validity.
  const reusable =
    !numeric &&
    !compactReport &&
    detail === 'summary' &&
    isImmutableReportSnapshot(report);
  const cached = reusable ? summaryContent.get(report) : undefined;
  if (cached?.topic === scope.topic) return cached.content;
  if (scope.window.typedHeartRateCategory !== undefined) {
    const typed = report.typedHeartRate;
    if (!typed || typed.category !== scope.window.typedHeartRateCategory)
      return '';
    const { category, meanBpm, sampleCount, unit } = typed;
    const { fromInclusive, toExclusive } = scope.window;
    return (
      'typed_heart_rate: ' +
      JSON.stringify({
        category,
        fromInclusive,
        toExclusive,
        unit,
        meanBpm,
        sampleCount,
        ...unavailableNumericFacts(numeric, {}, true),
      })
    );
  }
  const projected = projectHealthContext(report, detail, numeric);
  const { period, calendarDays, partialDates } = projected;
  const facts =
    compactReport && detail === 'summary' && !projected.doseHistory
      ? compactReportToolFacts(scope.topic, projected)
      : scope.topic === 'measurements' || scope.topic === 'activity'
        ? { quantities: projected.quantities }
        : scope.topic === 'medications' && projected.doseHistory
          ? {}
          : { [scope.topic]: projected[scope.topic] };
  const content =
    'health_context: ' +
    JSON.stringify({
      topic: scope.topic,
      period,
      calendarDays,
      partialDates,
      ...facts,
      ...unavailableNumericFacts(numeric, facts),
      ...(projected.detailRowsOmitted
        ? { detailRowsOmitted: projected.detailRowsOmitted }
        : {}),
      ...(scope.topic === 'medications' && projected.doseHistory
        ? { doseHistory: projected.doseHistory }
        : {}),
      // App-authored meanings accompany the tool result; no extra samples or availability claims are inferred.
      statisticSemantics: healthMaterialMeaning(scope.topic, projected),
      limitations: healthMaterialLimitations(scope.topic, projected),
    });
  if (reusable) summaryContent.set(report, { topic: scope.topic, content });
  return content;
}

/** The same period in the words of the app, as every model reads it. */
export const healthContextContent = (
  ...input: Parameters<typeof healthContextValues>
) => readableMaterialText(healthContextValues(...input));
