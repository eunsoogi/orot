import { useContext, useRef } from 'react';
import {
  RootTabPresentationAction,
  rootVisitActionCurrent,
} from '../routes/RetainedRootTabPresentation';
import type { DietSessionState } from './dietSession';
import type { DietRepository } from './dietRepository';

/** Keep a covered Diet read on its last selected inputs, not on new hidden revisions.
 * The live root guard independently rejects stale input and the phase/owner epoch. */
export function useDietHomeTabAuthority(
  active: boolean,
  repository: DietRepository,
  state: DietSessionState,
) {
  const rootActionCurrent = useContext(RootTabPresentationAction);
  const latestRootAction = useRef(rootActionCurrent);
  latestRootAction.current = rootActionCurrent;
  const selected = useRef({ repository, state, active, revision: 0 });
  const previous = selected.current;
  if (!rootActionCurrent || active) {
    selected.current = {
      repository,
      state,
      active,
      revision:
        previous.active === active && previous.repository === repository
          ? previous.revision
          : previous.revision + 1,
    };
  } else if (previous.active) {
    selected.current = { ...previous, active, revision: previous.revision + 1 };
  }
  const captured = selected.current;
  const sameOwner = () =>
    captured.active &&
    selected.current.revision === captured.revision &&
    selected.current.repository === captured.repository;
  const sameDay = () =>
    selected.current.state.date === captured.state.date &&
    selected.current.state.revision === captured.state.revision;
  const canComplete = () =>
    !rootActionCurrent || (sameOwner() && rootActionCurrent());
  const canAct = () => canComplete() && (!rootActionCurrent || sameDay());
  /** For work that this render started and that a prompt or an inactive phase can outlast. */
  const canContinue = () =>
    !rootActionCurrent ||
    (sameOwner() &&
      sameDay() &&
      rootVisitActionCurrent(rootActionCurrent, latestRootAction.current));
  return {
    input: captured,
    retained: rootActionCurrent !== null,
    canAct,
    canComplete,
    canContinue,
    guard:
      <A extends unknown[], R>(action: (...args: A) => R) =>
      (...args: A) =>
        canAct() ? action(...args) : undefined,
  };
}
