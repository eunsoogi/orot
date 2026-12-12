import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import { prepareDietMenuAnalysis } from './dietMenuAnalysisStart';
import type { DietRouteActions } from './dietRouteActions';
import { useDietSession, type DietSession } from './dietSession';
import type { MealMenuRecognitionGate } from './mealMenuRecognitionGate';

/** What the menu area offers: the find button, or the one-line reason it cannot. */
export type DietMenuFindState =
  | { readonly status: 'checking' }
  | { readonly status: 'available'; readonly providerName: string }
  | { readonly status: 'unselected' | 'unsupported' };

function findState(gate: MealMenuRecognitionGate): DietMenuFindState {
  if ('input' in gate)
    return { status: 'available', providerName: gate.input.providerName };
  // A model that is chosen but unreachable right now keeps the hint to change it.
  return {
    status: gate.status === 'unselected' ? 'unselected' : 'unsupported',
  };
}

/**
 * "{받는 곳}로 메뉴 찾기" on the meal detail (SPEC 3.4): works even when automatic analysis is
 * off, asks for consent first when this account and model have not agreed, and returns to
 * the detail. The state follows the selected model while the detail is open.
 */
export function useDietMenuFind({
  mealId,
  session,
  actions,
}: {
  readonly mealId: string | null;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
}) {
  const ports = useDietMenuAnalysis();
  const [state, setState] = useState<DietMenuFindState>({
    status: 'checking',
  });
  const [opening, setOpening] = useState(false);
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    let current = true;
    ports
      .check('manual')
      .then(gate => current && setState(findState(gate)))
      .catch(() => current && setState({ status: 'unsupported' }));
    return () => {
      current = false;
    };
  }, [ports, checks]);
  useEffect(
    () => ports.subscribeModel(() => setChecks(count => count + 1)),
    [ports],
  );

  const find = useCallback(async () => {
    if (!mealId || opening) return;
    setOpening(true);
    try {
      const analyze = await prepareDietMenuAnalysis(
        ports,
        session,
        { mealIds: [mealId], trigger: 'manual', next: 'detail' },
        () => actions.ownership?.isCurrent() !== false,
      );
      if (!analyze) return setChecks(count => count + 1);
      session.update({ menuResult: null });
      actions.push('diet-menu-analysis');
    } finally {
      setOpening(false);
    }
  }, [actions, mealId, opening, ports, session]);

  return { state, opening, find };
}

// Reserve the back destination, but mount no editor until registration analysis ends.
export function useRegistrationAnalysis(actions: DietRouteActions) {
  const [state, session] = useDietSession();
  const [initial] = useState(state.analysis);
  const pushed = useRef(false);
  const pending =
    initial?.trigger === 'registration' &&
    initial.next === 'detail' &&
    initial.mealIds[0] === state.openMealId &&
    state.analysis === initial;
  useLayoutEffect(() => {
    if (!pending || pushed.current || session.getState().analysis !== initial)
      return;
    if (actions.ownership?.isCurrent() === false) return;
    pushed.current = true;
    if (
      !actions.push('diet-menu-analysis') &&
      session.getState().analysis === initial
    )
      session.update({ analysis: null });
  }, [actions, initial, pending, session]);
  return pending;
}
