import { healthContextReportCacheKey } from '../../healthEvidence/healthContext/reportCacheKey';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HealthPatternRecommendationSummary } from '../../healthEvidence/healthContext/healthPatternEligibility';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import type { AiFeatureServices } from './featureServiceTypes';
import { stableJson } from './evidenceUtils';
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
  readonly menu: object;
};

/** Only an installed reader of already committed summary facts may be supplied.
 * There is no fallback path from a missing receipt to a detailed data read. */
export function useCommittedHealthPatternRecommendations({
  window,
  isCurrent,
  readCommitted,
  retainOnInactive = false,
  recommend,
  onSettled,
}: {
  readonly window?: HealthContextWindow;
  readonly isCurrent: () => boolean;
  readonly readCommitted?: ReadCommittedHealthPatternSummary;
  readonly retainOnInactive?: boolean;
  readonly onSettled?: () => void;
  readonly recommend?: AiFeatureServices['recommendHealthPatterns'];
}) {
  const [loaded, setLoaded] = useState<Loaded>();
  const receipt = useRef<AbortController | undefined>(undefined);
  // The producer also uses this signal to reprove its generation at dispatch.
  // Publishing a snapshot must not revoke it. Only retire the actual read scope.
  useLayoutEffect(
    () => () => {
      receipt.current?.abort();
      receipt.current = undefined;
    },
    [isCurrent, readCommitted, window],
  );

  const matching =
    loaded && loaded.window === window && loaded.reader === readCommitted
      ? loaded
      : undefined;
  const currentOwner = !!matching && matching.owner === isCurrent;
  const summary =
    currentOwner || retainOnInactive ? matching?.summary : undefined;
  // Returning to the app keeps settled content without any I/O. A subsequent
  // gesture needs a new receipt if the old action lifetime was interrupted.
  const needsRead = !summary || (!currentOwner && !!recommend);
  useEffect(() => {
    if (
      !window ||
      !readCommitted ||
      !needsRead ||
      !isCurrent() ||
      receipt.current
    )
      return;
    const controller = new AbortController();
    receipt.current = controller;
    const current = () => !controller.signal.aborted && isCurrent();
    const publish = (value: HealthPatternRecommendationSummary) => {
      if (!current()) return;
      setLoaded(previous => ({
        window,
        owner: isCurrent,
        reader: readCommitted,
        summary: value,
        // After a scene pause only the wording may survive. Dispatch always
        // uses the freshly issued receipt, even for identical local facts.
        menu:
          retainOnInactive &&
          previous?.window === window &&
          previous.reader === readCommitted &&
          value.status === 'ready' &&
          stableJson(previous.summary) === stableJson(value)
            ? previous.menu
            : {},
      }));
    };
    Promise.resolve()
      .then(async () => {
        if (!current()) return;
        const value = await readCommitted({
          window,
          isCurrent: current,
          signal: controller.signal,
        });
        if (
          value.status === 'ready' &&
          healthContextReportCacheKey(value.window, ['measurements']) !==
            healthContextReportCacheKey(window, ['measurements'])
        ) {
          publish({ status: 'unavailable' });
          return;
        }
        publish(value);
      })
      .catch(() => publish({ status: 'unavailable' }));
  }, [isCurrent, needsRead, readCommitted, retainOnInactive, window]);

  const plans = useHealthPatternRecommendations({
    summary,
    menu: matching?.menu,
    isCurrent,
    recommend: currentOwner ? recommend : undefined,
    retainOnInactive,
    onSettled,
  });
  const status =
    summary &&
    (summary.status === 'ready'
      ? ('ready' as const)
      : ('unavailable' as const));
  return { plans, status };
}
