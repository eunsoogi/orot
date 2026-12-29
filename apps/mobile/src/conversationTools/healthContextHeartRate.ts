import { activeScopedHealthRun } from '../aiFeatures/integration/scopedHealthRunRegistry';
import type { ScopedHealthRun } from '../healthEvidence/healthContext/scopedHealthRun';
import { scopedHealthContextReader } from '../healthEvidence/healthContext/scopedHealthContextReader';
import type { EvidenceBatch, EvidenceSearchRequest } from '@orot/agent-runtime';
import { TimestampSchema } from '@orot/domain';
import { localQueryTimestampKey } from '@orot/storage';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { parseHealthNumericRequests } from '../healthEvidence/healthContext/numericRequest';
import { registerHealthContextEvidence } from '../aiFeatures/integration/healthContextEvidence';
import type { HealthContextReader } from '../healthEvidence/healthContext/reader';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import {
  HEALTH_CONTEXT_HEART_RATE_CATEGORIES,
  type HealthContextHeartRateCategory,
} from '../healthEvidence/healthContext/types';
import {
  healthContextPeriodGaps,
  periodCoverage,
  withinAllowedPeriod,
} from './healthContextBoundedPeriod';
import { supportedTypedHeartRatePeriod } from '../healthEvidence/typedHeartRateWindow';

/** One heart-rate category over exact instants, as named by a
 * `local-health-context` window. The window's time zone does not change the
 * instants, so it is not part of the read. */
export interface HealthContextHeartRatePeriod {
  readonly category: HealthContextHeartRateCategory;
  readonly fromInclusive: string;
  readonly toExclusive: string;
}

/** Gap names a model sees when a category read is refused. None of them
 * stands for a value: a missing category is reported missing, never zero. */
export const healthContextHeartRateGaps = {
  tooLarge: 'typed_heart_rate_scope_too_large_request_narrower_period',
  unavailable: 'typed_heart_rate_proof_unavailable',
  workout: 'workout_heart_rate_exact_association_unavailable',
  notAdmitted: 'typed_heart_rate_scope_not_admitted',
} as const;

/** Read the category and instants from a parsed tool window. Only a known
 * category and two ordered ISO instants with offsets are accepted. */
export function healthContextHeartRatePeriod(
  window: unknown,
): HealthContextHeartRatePeriod | undefined {
  if (!window || typeof window !== 'object' || Array.isArray(window)) return;
  const { heartRate, fromInclusive, toExclusive } = window as Record<
    string,
    unknown
  >;
  if (
    'dataAvailableThrough' in window ||
    !HEALTH_CONTEXT_HEART_RATE_CATEGORIES.includes(
      heartRate as HealthContextHeartRateCategory,
    ) ||
    typeof fromInclusive !== 'string' ||
    typeof toExclusive !== 'string' ||
    !TimestampSchema.safeParse(fromInclusive).success ||
    !TimestampSchema.safeParse(toExclusive).success
  )
    return;
  try {
    if (
      localQueryTimestampKey(fromInclusive) >=
      localQueryTimestampKey(toExclusive)
    )
      return;
  } catch {
    return;
  }
  return {
    category: heartRate as HealthContextHeartRateCategory,
    fromInclusive,
    toExclusive,
  };
}

/** The persisted scope of a category read. It keeps the UTC scope shape that
 * earlier saved answers carry, so a new answer and an old one restore and
 * revalidate through the same health-context source. */
export function healthContextHeartRateScope({
  category,
  fromInclusive,
  toExclusive,
}: HealthContextHeartRatePeriod) {
  return parseHealthContextScope({
    kind: 'health_context_period',
    version: 1,
    topic: 'measurements',
    window: {
      fromInclusive,
      toExclusive,
      timeZone: 'UTC',
      typedHeartRateCategory: category,
    },
  });
}

type HeartRateRequest = Pick<
  EvidenceSearchRequest,
  'input' | 'signal' | 'resultLimit'
> &
  Partial<Pick<EvidenceSearchRequest, 'allowedScope'>>;

/** Read one ordinary, resting or walking category through the protected
 * health-context reader. This is an ordinary `local-health-context` read: the
 * caller has already applied its scope checks, and personal-record consent
 * still decides whether the result may reach a model. A workout value needs
 * the Overview workout association, which only the Conversation view owns. */
async function readHealthContextHeartRate(
  read: HealthContextReader,
  registry: LocalEvidenceReferenceRegistry,
  period: HealthContextHeartRatePeriod,
  request: HeartRateRequest,
  ownedRun?: ScopedHealthRun,
): Promise<{ item: EvidenceBatch['items'][number] } | { gap: string }> {
  const { signal } = request;
  if (
    !Number.isSafeInteger(request.resultLimit) ||
    request.resultLimit < 1 ||
    signal.aborted
  )
    return { gap: healthContextHeartRateGaps.notAdmitted };
  const numeric = parseHealthNumericRequests(request.input.numeric);
  if (period.category === 'workout_heart_rate')
    return { gap: healthContextHeartRateGaps.workout };
  if (!supportedTypedHeartRatePeriod(period.fromInclusive, period.toExclusive))
    return { gap: healthContextHeartRateGaps.tooLarge };
  const scope = healthContextHeartRateScope(period);
  if (!scope) return { gap: healthContextHeartRateGaps.notAdmitted };
  // Bind this turn to its own period. A restored reader can still hold a
  // valid answer for a different window, even for the same category.
  const run = ownedRun ?? activeScopedHealthRun(registry);
  const activeRead = run
    ? (scopedHealthContextReader(read, run) ?? read)
    : read;
  if (run && activeRead === read) run.trackRead(undefined);
  const report = await activeRead({ ...scope.window }, [scope.topic], signal);
  if (signal.aborted) return { gap: healthContextHeartRateGaps.notAdmitted };
  if (report.limitations.includes('typed_heart_rate_scope_too_large'))
    return { gap: healthContextHeartRateGaps.tooLarge };
  const typed = report.typedHeartRate;
  if (
    report.limitations.includes('typed_heart_rate_unavailable') ||
    stableJson(report.window) !== stableJson(scope.window) ||
    typed?.category !== period.category ||
    !typed.membershipRevision?.trim() ||
    !Number.isSafeInteger(typed.sampleCount) ||
    typed.sampleCount < 1 ||
    typed.unit !== 'BPM' ||
    !Number.isFinite(typed.meanBpm) ||
    typed.meanBpm <= 0
  )
    return { gap: healthContextHeartRateGaps.unavailable };
  return {
    item: registerHealthContextEvidence({
      read,
      scope,
      report,
      registry,
      scopedRun: run,
      numeric,
      boundedPeriod: request.allowedScope?.timeRange !== undefined,
    }),
  };
}

/** The `local-health-context` batch for one category. A refused or missing
 * category is a complete answer with a named gap, not a partial read. */
export async function searchHealthContextHeartRate(
  read: HealthContextReader,
  registry: LocalEvidenceReferenceRegistry,
  period: HealthContextHeartRatePeriod,
  request: HeartRateRequest,
  ownedRun?: ScopedHealthRun,
): Promise<EvidenceBatch> {
  const timeRange = request.allowedScope?.timeRange;
  const bounded = withinAllowedPeriod(period, timeRange);
  const result = bounded
    ? await readHealthContextHeartRate(
        read,
        registry,
        bounded.period,
        request,
        ownedRun,
      )
    : { gap: healthContextPeriodGaps.outside };
  const items = 'item' in result ? [result.item] : [];
  return {
    items,
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: items.map(item => item.sourceId),
        gaps: [
          ...('gap' in result ? [result.gap] : []),
          ...(bounded?.limited ? [healthContextPeriodGaps.limited] : []),
        ],
        truncated: false,
        ...periodCoverage(
          timeRange,
          items.length > 0 ? bounded?.period : undefined,
        ),
        resultLimit: request.resultLimit,
        returnedCount: items.length,
      },
    ],
    conflicts: [],
  };
}
