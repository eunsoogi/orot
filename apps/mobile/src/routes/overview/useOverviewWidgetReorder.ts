import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import {
  readOverviewDragGeometry,
  measureOverviewWidgetGrid,
  sameOverviewDragOrigin,
  scrollWithinOverviewWidgetLane,
  type OverviewDragGeometry,
  type OverviewWidgetGridHost,
} from './overviewWidgetGridMeasurement';
import type { OverviewWidgetChoice } from './metricSelection';
import { captureOverviewWidgetOwner } from './commitOverviewWidgetMove';
import type { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';
import { useCommitOverviewWidgetReorder } from './useCommitOverviewWidgetReorder';
import { useOverviewWidgetRoute } from './useOverviewWidgetRoute';
import { overviewDragPointer } from './overviewWidgetDragPointer';
import type { OverviewWidgetLongPress } from './OverviewWidgetLongPressSurface';
import {
  publishOverviewLift,
  overviewWidgetFingerPosition,
  readOverviewWidgetPickup,
  type OverviewWidgetPickup,
  type OverviewWidgetLift,
} from './overviewWidgetLift';

type Slots = ReturnType<typeof overviewWidgetInsertionSlots>;
type Capture = ReturnType<typeof captureOverviewWidgetOwner>;
type Drag = ReturnType<typeof overviewDragPointer.start> & {
  readonly from: number;
  readonly choice: OverviewWidgetChoice;
  readonly paint?: Parameters<typeof publishOverviewLift>[0]['paint'];
  readonly sequence: number;
  readonly pickup: OverviewWidgetPickup;
  readonly slots: Slots;
  readonly captured: Capture;
  readonly origin: OverviewDragGeometry;
  readonly releaseScroll?: () => void;
  raf?: number;
  target?: number;
};

export function useOverviewWidgetReorder(
  choices: readonly OverviewWidgetChoice[],
  width: number,
  fontScale: number,
  windowHeight: number,
) {
  const scroll = useNavigationRouteScrollPosition();
  const grid = useRef<OverviewWidgetGridHost>(null);
  const marker = useRef<OverviewWidgetGridHost>(null);
  const state = useRef<Drag | null>(null);
  const geometry = useRef(0);
  const mounted = useRef(true);
  const [preview, setPreview] = useState<{
    from: number;
    slot: Slots[number];
  }>();
  const [lift, setLift] = useState<OverviewWidgetLift>();
  const stop = useCallback(() => {
    const prior = state.current;
    state.current = null;
    overviewDragPointer.release(prior);
    if (mounted.current) {
      setPreview(undefined);
      setLift(undefined);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      overviewDragPointer.release(state.current);
      state.current = null;
    };
  }, []);
  const invalidateGeometry = useCallback(() => {
    geometry.current++;
    if (state.current) stop();
  }, [stop]);
  const { navigation, focused, visible, routeActive } =
    useOverviewWidgetRoute(invalidateGeometry);
  const { saving, failed, move } = useCommitOverviewWidgetReorder({
    choices,
    mounted,
    geometry,
    scroll,
    routeActive,
  });
  useLayoutEffect(
    () => invalidateGeometry(),
    [
      navigation,
      focused,
      visible,
      choices,
      width,
      fontScale,
      windowHeight,
      invalidateGeometry,
    ],
  );

  const readGeometry = (drag?: Drag, releasing = false) =>
    readOverviewDragGeometry(
      () => grid.current,
      scroll,
      measureOverviewWidgetGrid,
      drag && { marker, drag, releasing },
    );

  const canStart = () =>
    Boolean(routeActive() && !saving.current && !state.current);
  const begin = (
    from: number,
    heldTouch: OverviewWidgetLongPress,
    slots: Slots,
  ) => {
    const slot = slots[from];
    if (!canStart() || !slot) return false;
    const origin = readGeometry();
    if (!origin) return false;
    const pickup = {
      anchor: { x: heldTouch.localX, y: heldTouch.localY },
      windowPoint: { x: heldTouch.x, y: heldTouch.y },
    };
    const pickupPoint = readOverviewWidgetPickup(
      slot,
      origin.frame,
      pickup.anchor,
      pickup.windowPoint,
    );
    if (!pickupPoint) return false;
    const edgeLease = scroll?.beginDragScroll();
    const current: Drag = {
      from,
      choice: choices[from]!,
      paint: edgeLease?.paint,
      captured: captureOverviewWidgetOwner().catch(() => undefined),
      sequence: heldTouch.sequence,
      pickup,
      slots,
      origin,
      releaseScroll: edgeLease?.release ?? scroll?.suspendScroll(),
      ...overviewDragPointer.start(pickupPoint.x, pickupPoint.y),
      target: from,
    };
    state.current = current;
    setPreview({ from, slot });
    setLift(publishOverviewLift(current, origin, true));
    if (edgeLease) {
      const tick = () => {
        if (state.current !== current) return;
        const sample = readCurrentGeometry(current);
        if (!sample) return stop();
        current.raf = requestAnimationFrame(tick);
        updateLift(current, sample);
        if (!current.hasTravel) return;
        setTarget(current, sample);
        const { point } = current;
        scrollWithinOverviewWidgetLane(edgeLease.edge, point, sample, () =>
          current.point === point ? readCurrentGeometry(current) : undefined,
        );
      };
      current.raf = requestAnimationFrame(tick);
    }
    return true;
  };
  const readCurrentGeometry = (current: Drag, releasing = false) => {
    const active = () => state.current === current && routeActive();
    if (!active()) return;
    const sample = readGeometry(current, releasing);
    if (!sample || !active() || !sameOverviewDragOrigin(current.origin, sample))
      return;
    overviewDragPointer.observeHome(current, sample);
    return sample;
  };
  const setTarget = (current: Drag, sample: OverviewDragGeometry) => {
    const target = overviewDragPointer.dropTarget(current, width, sample);
    if (target === current.target) return;
    current.target = target;
    const slot = target === undefined ? undefined : current.slots[target];
    setPreview(slot && { from: current.from, slot });
  };
  const updateLift = (current: Drag, geometrySample: OverviewDragGeometry) => {
    const next = publishOverviewLift(current, geometrySample);
    setLift(prior =>
      prior?.from === next.from && prior.x === next.x && prior.y === next.y
        ? prior
        : next,
    );
  };
  const update = (from: number, pointer: OverviewWidgetLongPress) => {
    const current = state.current;
    if (
      !current ||
      current.from !== from ||
      pointer.sequence !== current.sequence
    )
      return;
    if (!routeActive() || pointer.phase === 'cancel') return stop();
    const point = overviewWidgetFingerPosition(
      current.grab,
      current.pickup,
      pointer,
    );
    if (![point.x, point.y].every(Number.isFinite)) return stop();
    const drop = pointer.phase === 'end';
    overviewDragPointer.move(current, point.x, point.y);
    const sample = readCurrentGeometry(current, drop);
    if (!sample) return stop();
    if (!drop) updateLift(current, sample);
    if (!current.hasTravel) {
      if (drop) stop();
      return;
    }
    if (!drop) return setTarget(current, sample);
    const target = overviewDragPointer.dropTarget(current, width, sample, true);
    stop();
    if (target === undefined) return;
    move(from, target, current.captured, current.origin.viewport).catch(
      () => {},
    );
  };
  return {
    grid,
    marker,
    preview,
    lift,
    failed,
    begin,
    update,
    stop,
    invalidateGeometry,
    move,
    canStart,
  };
}
