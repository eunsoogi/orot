import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import { recentHealthContextWindow } from '../../healthEvidence/healthContext/window';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { PersonalToolSourceRoute } from '../../ragConversation/personalToolSourceRoute';
import {
  defaultHealthPatternWeeks,
  healthPatternPreparationPhase,
  type HealthPatternReadOwner,
  type HealthPatternRouteCapability,
  type HealthPatternScreenOwner,
  type HealthPatternWindowWeeks,
} from './healthPatternScreenTypes';
import { prepareOverviewHealthPatternQuestions } from './healthPatternQuestionLabels';
import { openOwnedPatternSource } from './openOwnedPatternSource';
import { usePatternRecommendationIntent } from './usePatternRecommendationIntent';
import { useHealthPatternReadLifetime } from './useHealthPatternReadLifetime';
import { useOverviewOwnedPatternSuggestions } from './useOverviewOwnedPatternSuggestions';

const periods = [2, 4, 8] as const;
const ownsAdmittedPattern = (read?: HealthPatternReadOwner) =>
  (read?.ownsPresentation?.() ?? read?.isCurrent()) === true;

/** Keep one actual calendar window per selected period from a shared end boundary.
 * A recommendation never launches an analysis or reads detailed rows. */
export function useOverviewHealthPatternRouteOwner({
  services,
  capability,
  ownsRoute,
  canAct,
  subscribe,
}: {
  readonly services: AiFeatureServices;
  readonly capability: HealthPatternRouteCapability;
  readonly ownsRoute: () => boolean;
  readonly canAct: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}) {
  const store = useConversationSessions();
  const open = useContext(PersonalToolSourceRoute);
  const [acquisition, setAcquisition] = useState<'pending' | 'settled'>(
    'pending',
  );
  const [weeks, setPeriod] = useState<HealthPatternWindowWeeks>(
    defaultHealthPatternWeeks,
  );
  const [owned, setOwned] = useState<{
    read: HealthPatternReadOwner;
    end: ReturnType<typeof recentHealthContextWindow>;
  }>();
  useHealthPatternReadLifetime({
    capability,
    canAct,
    ownsRoute,
    subscribe,
    store,
    setAcquisition,
    setOwned,
  });
  const window = useMemo(() => {
    if (!owned) return;
    // Use completed civil days, not an assumed 24-hour interval or a partially sampled last day.
    return Object.freeze(
      recentHealthContextWindow(
        weeks * 7,
        owned.end.fromInclusive,
        owned.end.timeZone,
      ),
    );
  }, [weeks, owned]);
  const active = useCallback(
    () => canAct() && ownsRoute() && owned?.read.isCurrent() === true,
    [canAct, owned, ownsRoute],
  );
  const { requested, requestOtherQuestions, setWeeks, finishRequest } =
    usePatternRecommendationIntent({
      owned: owned?.read,
      active,
      weeks,
      setPeriod,
    });
  const subscribeActions = useCallback(
    (listener: () => void) => {
      const stopRoute = subscribe(listener);
      const stopProtection = owned?.read.subscribeAuthorization?.(listener);
      return () => {
        stopRoute();
        stopProtection?.();
      };
    },
    [owned, subscribe],
  );
  useLayoutEffect(() => {
    if (!requested) return;
    // Park the visible list, never a pending instruction to send data later.
    const cancel = () => {
      if (!active()) finishRequest();
    };
    cancel();
    return subscribeActions(cancel);
  }, [active, finishRequest, requested, subscribeActions]);
  const guardedServices = useMemo(() => {
    const read = services.readCommittedHealthPatternSummary;
    const recommendation = services.recommendHealthPatterns;
    const protect: Pick<
      AiFeatureServices,
      'readCommittedHealthPatternSummary' | 'recommendHealthPatterns'
    > = {
      readCommittedHealthPatternSummary:
        read &&
        (async request => {
          if (!active() || !(await owned?.read.confirm()) || !active())
            return { status: 'cancelled' };
          const summary = await read({
            ...request,
            isCurrent: () => active() && request.isCurrent(),
          });
          if (!active() || request.signal.aborted || !request.isCurrent())
            return { status: 'cancelled' };
          return summary;
        }),
      recommendHealthPatterns:
        recommendation &&
        (async request => {
          if (!active() || !(await owned?.read.confirm()) || !active())
            return [];
          const plans = await recommendation({
            ...request,
            isCurrent: () => active() && request.isCurrent(),
          });
          return active() ? plans : [];
        }),
    };
    return protect;
  }, [services, owned, active]);
  const { plans, status } = useOverviewOwnedPatternSuggestions({
    onSettled: finishRequest,
    services: {
      readCommittedHealthPatternSummary:
        guardedServices.readCommittedHealthPatternSummary,
      recommendHealthPatterns: requested
        ? guardedServices.recommendHealthPatterns
        : undefined,
    },
    window,
    actionsCurrent: active,
    retainOnInactive: true,
    subscribe: subscribeActions,
  });
  const options = useMemo(
    () =>
      periods.map(period => ({
        weeks: period,
        questions:
          period === weeks && window && status === 'ready'
            ? prepareOverviewHealthPatternQuestions(plans)
            : [],
      })),
    [plans, status, weeks, window],
  );
  const live = useRef({ options, weeks, window });
  const optionListeners = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    live.current = { options, weeks, window };
    for (const listener of optionListeners.current) listener();
  }, [options, weeks, window]);
  const owner = useMemo(
    (): HealthPatternScreenOwner => ({
      get windows() {
        return live.current.options;
      },
      ownsData: () => ownsRoute() && ownsAdmittedPattern(owned?.read),
      canAct: active,
      subscribe(listener) {
        optionListeners.current.add(listener);
        const stop = subscribeActions(listener);
        return () => {
          optionListeners.current.delete(listener);
          stop();
        };
      },
      launchSelected(question, scope) {
        const current = live.current;
        // A tap needs the open screen. A sent message was already admitted.
        const admitted = scope.composerOrigin
          ? ownsRoute() && ownsAdmittedPattern(owned?.read)
          : active();
        return admitted &&
          current.window &&
          scope.weeks === current.weeks &&
          current.options.some(
            candidate =>
              candidate.weeks === current.weeks &&
              candidate.questions.includes(question),
          ) &&
          owned
          ? owned.read.launch(question, current.window, scope)
          : Promise.resolve({ status: 'cancelled' });
      },
      openSource: (result, reference) =>
        openOwnedPatternSource(open, owned?.read, active, result, reference),
    }),
    [ownsRoute, owned, active, subscribeActions, open],
  );
  const phase = healthPatternPreparationPhase(
    !!window && ownsRoute() && ownsAdmittedPattern(owned?.read),
    acquisition,
    !!services.readCommittedHealthPatternSummary,
    status,
  );
  return {
    owner,
    weeks,
    setWeeks,
    phase,
    requestOtherQuestions:
      phase === 'ready' && !requested
        ? () => {
            if (
              live.current.window === window &&
              services.recommendHealthPatterns
            )
              requestOtherQuestions();
          }
        : undefined,
  };
}
