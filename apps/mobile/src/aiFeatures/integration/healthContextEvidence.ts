import { stableEvidenceReference } from './stableEvidenceReference';
import { registerPeriodCaptureReaders } from './periodCaptureReaders';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import {
  projectHealthContext,
  type HealthContextDetail,
} from '../../healthEvidence/healthContext/projection';
import {
  LocalEvidenceReferenceRegistry,
  type EvidenceSourceReadResult,
} from './evidenceRegistry';
import { unavailableNumericFacts } from '../../healthEvidence/healthContext/numericRequest';
import type { HealthNumericRequests } from '../../healthEvidence/healthContext/numericProjection';
import { compactReportToolFacts } from '../../healthEvidence/healthContext/reportToolProjection';
import {
  healthMaterialLimitations,
  healthMaterialMeaning,
} from '../../healthEvidence/healthContext/materialMeaning';
import { fingerprint } from './evidenceUtils';
import { addReadableMaterial, readableMaterialText } from './materialValues';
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

/** Register a typed computed source: the original period is re-read, never reconstructed from model prose. */
export function registerHealthContextEvidence(input: {
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly read: HealthContextReader;
  readonly scope: HealthContextScope;
  readonly report: HealthContextReport;
  readonly detail?: HealthContextDetail;
  readonly compactReport?: boolean;
  readonly numeric?: HealthNumericRequests;
  readonly original?: EvidenceReference;
  readonly expectedRevision?: string;
  readonly boundedPeriod?: boolean;
}) {
  const { scope, report } = input;
  const revision =
    input.expectedRevision ?? healthContextRevision(scope, report);
  const id = `health-context-${fingerprint(scope)}`;
  const key = {};
  const createReaders = (read: HealthContextReader) => {
    const current = async (signal: AbortSignal) =>
      read(scope.window, [scope.topic], signal);
    const matches = (value: HealthContextReport) =>
      healthContextRevision(scope, value) === revision;
    const readSource = async (
      signal: AbortSignal,
    ): Promise<EvidenceSourceReadResult> => {
      if (signal.aborted) return { status: 'unavailable' };
      const value = await current(signal);
      return matches(value)
        ? {
            status: 'available',
            document: {
              sourceKind: 'health_context_period',
              scope,
              report: value,
            },
          }
        : { status: 'changed' };
    };
    return {
      readSource,
      validate: async (
        signal: AbortSignal,
        context: import('./evidenceValidationContext').EvidenceValidationContext,
      ) => {
        const value = await context.once(key, () => current(signal));
        return (
          !signal.aborted &&
          value.deletionGeneration === report.deletionGeneration &&
          matches(value)
        );
      },
    };
  };
  const issuedRead = input.read;
  const originalRead: HealthContextReader = (...args) => input.read(...args);
  const readers = createReaders(originalRead);
  registerPeriodCaptureReaders(
    readers,
    input.registry,
    issuedRead,
    createReaders,
    () => input.read === issuedRead,
    originalRead,
  );
  const item = addReadableMaterial(input.registry, {
    openSaved: async signal =>
      signal.aborted
        ? { status: 'unavailable' }
        : {
            status: 'available',
            document: {
              sourceKind: 'health_context_period',
              scope,
              report: await originalRead(scope.window, [scope.topic], signal),
            },
          },
    reference: input.original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: revision,
      evidenceId: id,
      evidenceRevision: revision,
      locator: { ...scope, window: { ...scope.window } },
      // An aggregate has no single event time. A period-bound run states only where it starts.
      effectiveTime: input.boundedPeriod ? scope.window.fromInclusive : null,
      reviewState: 'unknown',
    },
    content: healthContextValues(
      scope,
      report,
      input.detail,
      input.compactReport,
      input.numeric,
    ),
    ...readers,
  });
  let current = issuedHealthPromptEvidence.get(input.registry);
  if (!current) {
    current = new Map();
    issuedHealthPromptEvidence.set(input.registry, current);
  }
  current.set(stableEvidenceReference(item), item.content);
  return item;
}

/** Keep exact issued aliases and redacted content on their current registry, never in payload JSON. */
const issuedHealthPromptEvidence = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, string>
>();

export function ownsCanonicalHealthPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
) {
  return (
    issuedHealthPromptEvidence
      .get(registry)
      ?.get(stableEvidenceReference(item)) === item.content
  );
}
