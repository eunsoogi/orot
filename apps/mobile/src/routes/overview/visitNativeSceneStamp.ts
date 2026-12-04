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
