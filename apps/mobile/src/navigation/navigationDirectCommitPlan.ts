import { splitPageActions } from './navigationPageActionLayout';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

/** Use the winning geometry plan, keeping the same registered owner during transitions. */
export function navigationDirectCommitPlan({
  actions,
  directBottom,
  railCapacity,
  canUseRail,
}: {
  actions: readonly NavigationRouteAction[];
  directBottom: readonly NavigationRouteAction[];
  railCapacity: number;
  canUseRail: boolean;
}) {
  const save = actions.find(action => action.directCommit?.kind === 'save');
  const cancel = actions.find(action => action.directCommit?.kind === 'cancel');
  const direct = canUseRail
    ? splitPageActions(actions, railCapacity).visible
    : directBottom;
  const fallback = Boolean(
    save && !direct.some(action => action.id === save.id),
  );
  const includes = (action: NavigationRouteAction) =>
    !fallback || (action !== save && action !== cancel);
  return {
    includes,
    reason: save?.directCommit?.reason,
    save: fallback ? save : undefined,
    cancel: fallback ? cancel : undefined,
  };
}
