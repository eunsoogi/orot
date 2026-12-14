import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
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
import { healthPatternQuestion } from './healthPatternQuestionLabels';
import { openOwnedPatternSource } from './openOwnedPatternSource';
import { usePatternRecommendationIntent } from './usePatternRecommendationIntent';
import { useOverviewOwnedPatternSuggestions } from './useOverviewOwnedPatternSuggestions';

const periods = [2, 4, 8] as const;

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
  const visible = useSyncExternalStore(subscribe, canAct);
  const [revision, setRevision] = useState(0);
  const open = useContext(PersonalToolSourceRoute);
  const [acquisition, setAcquisition] = useState<'pending' | 'settled'>(
    'pending',
  );
  const [summaryState, setSummaryState] = useState<{
    window: ReturnType<typeof recentHealthContextWindow>;
    status: 'ready' | 'unavailable';
  }>();
  const [weeks, setPeriod] = useState<HealthPatternWindowWeeks>(
    defaultHealthPatternWeeks,
  );
  const [owned, setOwned] = useState<{
    read: HealthPatternReadOwner;
    end: ReturnType<typeof recentHealthContextWindow>;
  }>();
  useEffect(() => {
    if (!visible) return;
    setAcquisition('pending');
    const operation = new AbortController();
    let acquired: HealthPatternReadOwner | undefined;
    const current = () => !operation.signal.aborted && canAct() && ownsRoute();
    // Revoke immediately on every true route retirement, not merely on a rendered change.
    const stop = subscribe(() => {
      if (!current() && !operation.signal.aborted) {
        operation.abort();
        setRevision(value => value + 1);
      }
    });
    capability
      .acquire({
        signal: operation.signal,
        store,
        isCurrent: current,
        retire() {
          operation.abort();
          setAcquisition('settled');
          setOwned(previous =>
            previous?.read === acquired ? undefined : previous,
          );
        },
      })
      .then(read => {
        if (current()) setAcquisition('settled');
        if (!read || !current()) {
          read?.dispose();
          return;
        }
        acquired = read;
        setOwned({ read, end: recentHealthContextWindow(1) });
      })
      .catch(() => {
        if (current()) setAcquisition('settled');
      });
    return () => {
      operation.abort();
      acquired?.dispose();
      stop();
    };
  }, [capability, visible, revision, canAct, ownsRoute, subscribe, store]);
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
  const { requested, requestOtherQuestions, setWeeks } =
    usePatternRecommendationIntent({
      owned: owned?.read,
      active,
      weeks,
      setPeriod,
    });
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
          setSummaryState({
            window: request.window,
            status: summary.status === 'ready' ? 'ready' : 'unavailable',
          });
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
  const plans = useOverviewOwnedPatternSuggestions({
    services: {
      readCommittedHealthPatternSummary:
        guardedServices.readCommittedHealthPatternSummary,
      recommendHealthPatterns: requested
        ? guardedServices.recommendHealthPatterns
        : undefined,
    },
    window,
    actionsCurrent: active,
    subscribe,
  });
  const options = useMemo(
    () =>
      periods.map(period => ({
        weeks: period,
        questions:
          period === weeks && window
            ? plans.map(plan =>
                Object.freeze({ plan, question: healthPatternQuestion(plan) }),
              )
            : [],
      })),
    [plans, weeks, window],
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
      ownsData: () => ownsRoute() && owned?.read.isCurrent() === true,
      canAct: active,
      subscribe(listener) {
        optionListeners.current.add(listener);
        const stop = subscribe(listener);
        return () => {
          optionListeners.current.delete(listener);
          stop();
        };
      },
      launchSelected(question, scope) {
        const current = live.current;
        return active() &&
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
    [ownsRoute, owned, active, subscribe, open],
  );
  const phase = healthPatternPreparationPhase(
    visible,
    !!window && active(),
    acquisition,
    !!services.readCommittedHealthPatternSummary,
    summaryState?.window === window ? summaryState?.status : undefined,
  );
  return {
    owner,
    weeks,
    setWeeks,
    phase,
    requestOtherQuestions:
      phase === 'ready' && !requested ? requestOtherQuestions : undefined,
  };
}
