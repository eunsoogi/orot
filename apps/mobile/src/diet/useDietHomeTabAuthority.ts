import { useContext, useRef } from 'react';
import { RootTabPresentationAction } from '../routes/RetainedRootTabPresentation';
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
  /** Whether this render's stay on the tab, date and repository still lasts. An
   * inactive or locked app does not end it, so this alone admits no action. */
  const ownsVisit = () =>
    !rootActionCurrent ||
    (sameOwner() && selected.current.state.date === captured.state.date);
  return {
    input: captured,
    retained: rootActionCurrent !== null,
    canAct,
    canComplete,
    ownsVisit,
    guard:
      <A extends unknown[], R>(action: (...args: A) => R) =>
      (...args: A) =>
        canAct() ? action(...args) : undefined,
  };
}
