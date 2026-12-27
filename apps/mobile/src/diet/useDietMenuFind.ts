import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import {
  checkThroughInterruptions,
  prepareDietMenuAnalysis,
} from './dietMenuAnalysisStart';
import type { DietRouteActions } from './dietRouteActions';
import { useDietSession, type DietSession } from './dietSession';
import { useDietJobAccess } from './useDietJobAccess';
import type { MealMenuRecognitionGate } from './mealMenuRecognitionGate';

/** What the menu area offers: the find button, or the one-line reason it cannot. */
export type DietMenuFindState =
  | { readonly status: 'checking' }
  | { readonly status: 'available'; readonly providerName: string }
  | { readonly status: 'unselected' | 'unsupported' | 'unavailable' };

function findState(gate: MealMenuRecognitionGate): DietMenuFindState {
  if ('input' in gate)
    return { status: 'available', providerName: gate.input.providerName };
  if (gate.status === 'unselected' || gate.status === 'unsupported')
    return { status: gate.status };
  return { status: 'unavailable' };
}

/**
 * "{받는 곳}로 메뉴 찾기" on the meal detail (SPEC 3.4): works even when automatic analysis is
 * off, and returns to the detail. Without a transfer consent for this account and model
 * nothing is sent; `consentRecipient` then names who the photos would go to, so that the
 * detail can point to the model settings. The state follows the selected model while the
 * detail is open.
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
  const access = useDietJobAccess(actions);
  const [state, setState] = useState<DietMenuFindState>({
    status: 'checking',
  });
  const [opening, setOpening] = useState(false);
  const [consentRecipient, setConsentRecipient] = useState<string | null>(null);
  const [checks, setChecks] = useState(0);
  const checkVersion = useRef(0);
  const refresh = useCallback(() => {
    const version = ++checkVersion.current;
    setConsentRecipient(null);
    setState({ status: 'checking' });
    setChecks(version);
  }, []);
  useEffect(() => ports.subscribeModel(refresh), [ports, refresh]);
  useEffect(() => {
    let active = true;
    const current = () => active && checks === checkVersion.current;
    ports
      .check('manual')
      .then(gate => current() && setState(findState(gate)))
      .catch(() => current() && setState({ status: 'unavailable' }));
    return () => {
      active = false;
    };
  }, [ports, checks]);

  const find = useCallback(async () => {
    if (!mealId || opening || checks !== checkVersion.current) return;
    setOpening(true);
    setConsentRecipient(null);
    try {
      const { signal } = new AbortController();
      const gate = await prepareDietMenuAnalysis(
        checkThroughInterruptions(ports, access, signal),
        session,
        { mealIds: [mealId], trigger: 'manual', next: 'detail' },
        () => access.ready(signal, () => checks === checkVersion.current),
      );
      if (checks !== checkVersion.current) return;
      if (gate?.status === 'consent_required')
        return setConsentRecipient(gate.input.recipient);
      if (gate?.status !== 'ready') return refresh();
      session.update({ menuResult: null });
      const { analysis } = session.getState();
      let opened = false;
      await access.open(signal, latest => {
        opened = Boolean(latest.push('diet-menu-analysis'));
      });
      // A request without its screen would start by itself on a later visit.
      if (!opened && session.getState().analysis === analysis)
        session.update({ analysis: null });
    } finally {
      setOpening(false);
    }
  }, [access, checks, mealId, opening, ports, refresh, session]);

  const openModelSettings = () => {
    // The notice is about the consent of this moment; the person presses again after it.
    if (actions.push('settings-provider')) setConsentRecipient(null);
  };
  return { state, opening, find, consentRecipient, openModelSettings };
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
