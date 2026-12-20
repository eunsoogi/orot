import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { NavigationContext } from '@react-navigation/native';
import type { GestureResponderEvent } from 'react-native';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import {
  sameOverviewViewport,
  readOverviewDragGeometry,
  measureOverviewWidgetGrid,
  sameOverviewDragOrigin,
  scrollWithinOverviewWidgetLane,
  type OverviewDragGeometry,
  type OverviewWidgetGridHost,
} from './overviewWidgetGridMeasurement';
import type { OverviewWidgetChoice } from './metricSelection';
import {
  captureOverviewWidgetOwner,
  commitOverviewWidgetMove,
} from './commitOverviewWidgetMove';
import type { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';
import { overviewDragPointer } from './overviewWidgetDragPointer';

type Slots = ReturnType<typeof overviewWidgetInsertionSlots>;
type Pointer = GestureResponderEvent['nativeEvent'];
type Capture = ReturnType<typeof captureOverviewWidgetOwner>;
type Drag = ReturnType<typeof overviewDragPointer.start> & {
  readonly from: number;
  readonly pointer: Pointer['identifier'];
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
  const navigation = useContext(NavigationContext);
  const visible = useContext(ConversationOverviewVisibility);
  const liveRoute = useRef({ navigation, visible });
  liveRoute.current = { navigation, visible };
  const routeActive = () =>
    liveRoute.current.visible &&
    liveRoute.current.navigation?.isFocused() === true;
  const [focused, setFocused] = useState(() => navigation?.isFocused());
  const scroll = useNavigationRouteScrollPosition();
  const grid = useRef<OverviewWidgetGridHost>(null);
  const marker = useRef<OverviewWidgetGridHost>(null);
  const state = useRef<Drag | null>(null);
  const saving = useRef(false);
  const geometry = useRef(0);
  const mounted = useRef(true);
  const [preview, setPreview] = useState<{
    from: number;
    slot: Slots[number];
  }>();
  const [failed, setFailed] = useState(false);
  const stop = useCallback(() => {
    const prior = state.current;
    state.current = null;
    overviewDragPointer.release(prior);
    if (mounted.current) setPreview(undefined);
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
  useEffect(() => {
    if (!navigation) return;
    const update = () => setFocused(navigation.isFocused());
    update();
    const focus = navigation.addListener('focus', update);
    const blur = navigation.addListener('blur', () => {
      if (liveRoute.current.navigation !== navigation) return;
      // Retire held and saving drags even when React batches the next focus.
      invalidateGeometry();
      update();
    });
    return () => {
      focus();
      blur();
    };
  }, [navigation, invalidateGeometry]);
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

  const readGeometry = (drag?: Drag, releasing = false) =>
    readOverviewDragGeometry(
      () => grid.current,
      scroll,
      measureOverviewWidgetGrid,
      drag && { marker, drag, releasing },
    );

  const canStart = () =>
    Boolean(routeActive() && !saving.current && !state.current);
  const begin = (from: number, pointer: Pointer, slots: Slots) => {
    if (!canStart() || !slots[from] || pointer.touches.length !== 1)
      return false;
    const origin = readGeometry();
    if (!origin) return false;
    const edgeLease = scroll?.beginDragScroll();
    const current: Drag = {
      from,
      captured: captureOverviewWidgetOwner().catch(() => undefined),
      pointer: pointer.identifier,
      slots,
      origin,
      releaseScroll: edgeLease?.release ?? scroll?.suspendScroll(),
      ...overviewDragPointer.start(pointer.pageX, pointer.pageY),
      target: from,
    };
    state.current = current;
    setPreview({ from, slot: slots[from]! });
    if (edgeLease) {
      const tick = () => {
        if (state.current !== current) return;
        const sample = readCurrentGeometry(current);
        if (!sample) return stop();
        current.raf = requestAnimationFrame(tick);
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
  const update = (pointer: Pointer, drop: boolean) => {
    const current = state.current;
    if (!current) return;
    if (
      !routeActive() ||
      pointer.identifier !== current.pointer ||
      pointer.touches.length > 1
    ) {
      stop();
      return;
    }
    overviewDragPointer.move(current, pointer.pageX, pointer.pageY);
    const sample = readCurrentGeometry(current, drop);
    if (!sample) return stop();
    if (!current.hasTravel) {
      if (drop) stop();
      return;
    }
    if (!drop) return setTarget(current, sample);
    const target = overviewDragPointer.dropTarget(current, width, sample, true);
    stop();
    if (target === undefined) return;
    const { from, captured, origin } = current;
    move(from, target, captured, origin.viewport).catch(() => {});
  };
  return {
    grid,
    marker,
    preview,
    failed,
    begin,
    update,
    stop,
    invalidateGeometry,
    move,
    canStart,
  };
}
