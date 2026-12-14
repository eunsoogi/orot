import { useEffect, useState } from 'react';
import type { HealthPatternRecommendationSummary } from '../../healthEvidence/healthContext/healthPatternEligibility';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import type { AiFeatureServices } from './featureServiceTypes';
import { useHealthPatternRecommendations } from './useHealthPatternRecommendations';

export type ReadCommittedHealthPatternSummary = (input: {
  readonly window: HealthContextWindow;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}) => Promise<HealthPatternRecommendationSummary>;

type Loaded = {
  readonly window: HealthContextWindow;
  readonly owner: () => boolean;
  readonly reader: ReadCommittedHealthPatternSummary;
  readonly summary: HealthPatternRecommendationSummary;
};

/** Only an installed reader of already committed summary facts may be supplied.
 * There is no fallback path from a missing receipt to a detailed data read. */
export function useCommittedHealthPatternRecommendations({
  window,
  isCurrent,
  readCommitted,
  recommend,
}: {
  readonly window?: HealthContextWindow;
  readonly isCurrent: () => boolean;
  readonly readCommitted?: ReadCommittedHealthPatternSummary;
  readonly recommend?: AiFeatureServices['recommendHealthPatterns'];
}) {
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    if (!window || !readCommitted || !isCurrent()) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCurrent();
    void Promise.resolve()
      .then(async () => {
        if (!current()) return;
        const summary = await readCommitted({
          window,
          isCurrent: current,
          signal: controller.signal,
        });
        if (current())
          setLoaded({
            window,
            owner: isCurrent,
            reader: readCommitted,
            summary,
          });
      })
      .catch(() => {
        // No current aggregate is preferable to reopening detail or old data.
      });
    return () => controller.abort();
  }, [isCurrent, readCommitted, window]);

  const summary =
    loaded &&
    loaded.window === window &&
    loaded.owner === isCurrent &&
    loaded.reader === readCommitted
      ? loaded.summary
      : undefined;
  return useHealthPatternRecommendations({ summary, isCurrent, recommend });
}
