import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { artifactViewCoverage } from './artifactViewBuilder';
import { viewParameter } from './viewParameter';
import { appDataReads } from './appDataReads';
import type { ConversationToolPreparationOwner } from './conversationToolContext';
import {
  healthContextHeartRateGaps,
  healthContextHeartRatePeriod,
  type HealthContextHeartRatePeriod,
} from './healthContextHeartRate';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { openAnswerRecords } from '../aiFeatures/integration/openAnswerSource';
import { admitOverviewHeartRateComparison } from '../aiFeatures/integration/overviewHeartRateComparisonRead';
import { prepareOverviewHeartRateRegistration } from '../aiFeatures/integration/overviewHeartRateEvidence';
import { overviewHeartRateComparisonView } from '../aiFeatures/integration/overviewStepChangeFact';
import { provedWorkoutPeriod } from '../aiFeatures/integration/overviewWorkoutHeartRateRead';
import { prepareWorkoutHeartRateEvidence } from '../aiFeatures/integration/overviewWorkoutHeartRateEvidence';
import { supportedTypedHeartRatePeriod } from '../healthEvidence/typedHeartRateWindow';

const dailyMean = 'overview_heart_rate';
type View = typeof dailyMean | typeof overviewHeartRateComparisonView;
type Register = (
  registry: LocalEvidenceReferenceRegistry,
) => EvidenceBatch['items'][number];

/** Prepare the one Overview source a view names. The daily mean must lie
 * inside the requested window; the comparison needs the window to cover both
 * complete weeks through the start of tomorrow; a workout value comes only
 * from the Overview workout association for the exact window. Each source
 * runs its own protected-data check. Proofs bind to the turn owner, not to
 * the request signal, because answer retention revalidates them after the
 * graph has finished and aborted that signal. */
async function prepareView(
  data: AiFeatureLocalData,
  view: View,
  period: HealthContextHeartRatePeriod,
  owner: { signal: AbortSignal; current: () => boolean },
): Promise<Register | undefined> {
  if (period.category === 'workout_heart_rate') {
    const requested = provedWorkoutPeriod(period);
    if (view !== dailyMean || !requested) return;
    const proof = await data.readOverviewWorkoutHeartRateSource?.(
      { ...requested },
      owner.signal,
      owner.current,
    );
    // A still-readable previous result is not evidence for this request.
    if (
      !proof ||
      proof.fact.category !== period.category ||
      proof.fact.fromInclusive !== requested.fromInclusive ||
      proof.fact.toExclusive !== requested.toExclusive
    )
      return;
    const register = await prepareWorkoutHeartRateEvidence(
      proof,
      openAnswerRecords(data),
    );
    return register && (await proof.confirmProtection()) ? register : undefined;
  }
  if (view === dailyMean)
    return prepareOverviewHeartRateRegistration(
      data,
      period,
      owner.signal,
      owner.current,
    );
  const comparison = await admitOverviewHeartRateComparison(
    period,
    data,
    owner.current,
  );
  return comparison?.read(owner.signal);
}

/** Add the Overview heart-rate views to `local-health-context` for a typed
 * Conversation turn. `view` reads the value the configured Overview card
 * shows for `window.heartRate`; without `view` the stock tool reads the
 * category for the window. There is no separate confirmation: the read is
 * authorized like any other health-context read. */
export function withOverviewHeartRateView(
  base: EvidenceSearchTool,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  owner: ConversationToolPreparationOwner,
  modelCurrent: () => boolean,
): EvidenceSearchTool {
  const views = [
    ...(data.readOverviewHeartRateSource ||
    data.readOverviewWorkoutHeartRateSource
      ? [dailyMean]
      : []),
    ...(data.readOverviewStepChangeSource
      ? [overviewHeartRateComparisonView]
      : []),
  ] as View[];
  const { properties } = base.inputSchema;
  if (
    base.id !== appDataReads.health ||
    !views.length ||
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties) ||
    'view' in properties
  )
    return base;
  const parseInput = (value: unknown): JsonObject | undefined => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return base.parseInput(value);
    const { view, ...rest } = value as Record<string, unknown>;
    if (view === undefined) return base.parseInput(value);
    const parsed = views.includes(view as View)
      ? base.parseInput(rest)
      : undefined;
    const period = healthContextHeartRatePeriod(parsed?.window);
    if (
      !parsed ||
      !period ||
      (view === overviewHeartRateComparisonView &&
        period.category !== 'ordinary_average')
    )
      return undefined;
    return { ...parsed, view: view as View };
  };
  return {
    ...base,
    inputSchema: {
      ...base.inputSchema,
      properties: {
        ...properties,
        view: viewParameter(
          views,
          'With window.heartRate, view=overview_heart_rate reads the configured Overview daily mean inside the window, the only source of workout heart rate. view=overview_heart_rate_comparison with ordinary_average reads its Recent Changes; the window must span both weeks through the start of tomorrow.',
        ),
      },
    },
    parseInput,
    async search(request) {
      const view = request.input.view as View | undefined;
      if (view === undefined) return base.search(request);
      const parsed = parseInput(request.input);
      const period = healthContextHeartRatePeriod(parsed?.window);
      const ownerCurrent = () =>
        !owner.signal.aborted &&
        owner.operationRunId === request.operationRunId &&
        modelCurrent();
      const current = () => ownerCurrent() && !request.signal.aborted;
      const empty = (gap: string) =>
        artifactViewCoverage([], 'personal_record', request.resultLimit, gap);
      // Same scope checks as a stock period read: an aggregate cannot be
      // narrowed to source IDs or a time range after it is computed.
      if (
        !period ||
        !current() ||
        !request.allowedScope.sourceKinds.includes('personal_record') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1
      )
        return empty(healthContextHeartRateGaps.notAdmitted);
      if (
        !supportedTypedHeartRatePeriod(period.fromInclusive, period.toExclusive)
      )
        return empty(healthContextHeartRateGaps.tooLarge);
      const register = await prepareView(data, view, period, {
        signal: owner.signal,
        current: ownerCurrent,
      });
      if (!register || !current())
        return empty(
          period.category === 'workout_heart_rate'
            ? healthContextHeartRateGaps.workout
            : view + '_unavailable',
        );
      return artifactViewCoverage(
        [register(registry)],
        'personal_record',
        request.resultLimit,
        '',
      );
    },
  };
}
