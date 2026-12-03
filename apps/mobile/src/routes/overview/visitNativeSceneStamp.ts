import type { OverviewNativeSceneIdentity } from '../../navigation/overviewNativeSceneAdmission';

/** Initial reads crossing a native phase, lock or window must not produce a
 * retained receipt, even if the JS route did not receive a phase event. */
export function sameInitialVisitScene(
  first: OverviewNativeSceneIdentity | undefined,
  last: OverviewNativeSceneIdentity | undefined,
): last is OverviewNativeSceneIdentity {
  return (
    !!first &&
    !!last &&
    first.window === last.window &&
    first.lock === last.lock &&
    first.active === last.active
  );
}

/** Ordinary foreground activation may advance, but never replace, the
 * report's native owner. A missing or rolled back stamp grants nothing. */
export function sameRetainedVisitScene(
  admitted: OverviewNativeSceneIdentity | undefined,
  resumed: OverviewNativeSceneIdentity | undefined,
) {
  return (
    !!admitted &&
    !!resumed &&
    admitted.window === resumed.window &&
    admitted.lock === resumed.lock &&
    resumed.active >= admitted.active
  );
}
