import { useRef, useState, type RefObject } from 'react';
import type { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import type { OverviewWidgetChoice } from './metricSelection';
import {
  captureOverviewWidgetOwner,
  commitOverviewWidgetMove,
} from './commitOverviewWidgetMove';
import { sameOverviewViewport } from './overviewWidgetGridMeasurement';

/** Save one accepted move through the shared preference writer. A route, layout or
 * storage change before the write leaves the stored order untouched. */
export function useCommitOverviewWidgetReorder({
  choices,
  routeActive,
  mounted,
  geometry,
  scroll,
}: {
  choices: readonly OverviewWidgetChoice[];
  routeActive: () => boolean;
  mounted: RefObject<boolean>;
  geometry: RefObject<number>;
  scroll: ReturnType<typeof useNavigationRouteScrollPosition>;
}) {
  const saving = useRef(false);
  const [failed, setFailed] = useState(false);
  const move = async (
    from: number,
    to: number,
    captured = captureOverviewWidgetOwner().catch(() => undefined),
    viewport = scroll?.readViewport() ?? undefined,
  ) => {
    if (!routeActive() || from === to || saving.current) return;
    const version = geometry.current;
    saving.current = true;
    setFailed(false);
    const routeCurrent = () =>
      mounted.current &&
      routeActive() &&
      geometry.current === version &&
      sameOverviewViewport(scroll?.readViewport() ?? undefined, viewport);
    try {
      const proof = await captured;
      if (!proof || !routeCurrent() || !proof.current()) return;
      await commitOverviewWidgetMove(
        proof.db,
        choices,
        from,
        to,
        () => routeCurrent() && proof.current(),
        proof.checkpoints,
      );
    } catch {
      if (routeCurrent()) setFailed(true);
    } finally {
      saving.current = false;
    }
  };

  return { saving, failed, move };
}
