import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  HEALTH_PATTERN_METRICS,
  HealthPatternMetric,
} from './healthPatternCatalog';
import type { HEALTH_PATTERN_PROJECTION } from './healthPatternProjection';
import type { HealthContextWindow } from './types';

type Scope = Readonly<{ window: HealthContextWindow }>;
/** Issues one source that opens every record of a day. A result calls it only
 * when citing each record on its own would pass the source limit. */
export type PatternDayReference = () => EvidenceReference | undefined;
type Observation = Readonly<{
  /** Canonical civil-day member span, or a complete admitted overnight episode. */
  from: string;
  through: string;
  sourceKey: string;
  count: number;
  value?: number;
  /** Meal comparison only: the evening this row belongs to. A meal eaten, or
   * sleep begun, after midnight and before 05:00 can belong to the day before. */
  nightOf?: string;
  references: readonly EvidenceReference[];
  dayReference?: PatternDayReference;
}>;
export type HealthPatternSeries = Readonly<{
  /** The same immutable session-owned capture object must bind both series. */
  scope: Scope;
  metric: HealthPatternMetric;
  projection: (typeof HEALTH_PATTERN_PROJECTION)[HealthPatternMetric];
  sourceKey: string;
  unit: (typeof HEALTH_PATTERN_METRICS)[HealthPatternMetric]['unit'];
  observations: readonly Observation[];
}>;

export type HealthPatternPair = Readonly<{
  exposureDate: string;
  outcomeDate: string;
  exposure: number;
  outcome: number;
  exposureReferences: readonly EvidenceReference[];
  outcomeReferences: readonly EvidenceReference[];
  exposureDayReference?: PatternDayReference;
  outcomeDayReference?: PatternDayReference;
}>;
