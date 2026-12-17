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
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import type { RouteScrollViewport } from '../../navigation/navigationRouteScrollViewport';
import {
  overviewDropTarget,
  sameOverviewViewport,
  measureOverviewWidgetGrid,
  type OverviewWidgetGridHost,
} from './overviewWidgetGridMeasurement';
import type { OverviewWidgetChoice } from './metricSelection';
import {
  captureOverviewWidgetOwner,
  commitOverviewWidgetMove,
} from './commitOverviewWidgetMove';
import type { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';

type Slots = ReturnType<typeof overviewWidgetInsertionSlots>;
type Pointer = GestureResponderEvent['nativeEvent'];
type Capture = ReturnType<typeof captureOverviewWidgetOwner>;
type Drag = {
  readonly from: number;
  readonly pointer: Pointer['identifier'];
  readonly slots: Slots;
  readonly captured: Capture;
  readonly viewport?: RouteScrollViewport;
  readonly releaseScroll?: () => void;
  frame?: { x: number; y: number; height: number; offset: number };
  raf?: number;
  point?: { x: number; y: number };
  target?: number;
};

function releaseDrag(drag: Drag | null) {
  if (drag?.raf !== undefined) cancelAnimationFrame(drag.raf);
  drag?.releaseScroll?.();
}

export function useOverviewWidgetReorder(
  choices: readonly OverviewWidgetChoice[],
  width: number,
  fontScale: number,
  windowHeight: number,
) {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(
    () => navigation?.isFocused() ?? false,
  );
  useEffect(() => {
    if (!navigation) return;
    const update = () => setFocused(navigation.isFocused());
    update();
    const focus = navigation.addListener('focus', update);
    const blur = navigation.addListener('blur', update);
    return () => {
      focus();
      blur();
    };
  }, [navigation]);
  const scroll = useNavigationRouteScrollPosition();
  const grid = useRef<OverviewWidgetGridHost>(null);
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
    releaseDrag(prior);
    if (mounted.current) setPreview(undefined);
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      releaseDrag(state.current);
      state.current = null;
    };
  }, []);
  const invalidateGeometry = useCallback(() => {
    geometry.current++;
    if (state.current) stop();
  }, [stop]);
  useLayoutEffect(
    () => invalidateGeometry(),
    [focused, choices, width, fontScale, windowHeight, invalidateGeometry],
  );

  const move = async (
    from: number,
    to: number,
    captured = captureOverviewWidgetOwner().catch(() => undefined),
    viewport = scroll?.readViewport() ?? undefined,
  ) => {
    if (!focused || from === to || saving.current) return;
    const version = geometry.current;
    saving.current = true;
    setFailed(false);
    const routeCurrent = () =>
      mounted.current &&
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

  const begin = (from: number, pointer: Pointer, slots: Slots) => {
    if (
      !focused ||
      saving.current ||
      state.current ||
      !slots[from] ||
      pointer.touches.length !== 1
    )
      return false;
    const viewport = scroll?.readViewport() ?? undefined;
    if (scroll && !viewport) return false;
    const edgeLease = scroll?.beginDragScroll();
    const current: Drag = {
      from,
      captured: captureOverviewWidgetOwner().catch(() => undefined),
      pointer: pointer.identifier,
      slots,
      viewport,
      releaseScroll: edgeLease?.release ?? scroll?.suspendScroll(),
      point: { x: pointer.pageX, y: pointer.pageY },
    };
    state.current = current;
    measureOverviewWidgetGrid(
      grid.current,
      (_x, _y, _width, height, pageX, pageY) => {
        if (state.current !== current) return;
        if (!Number.isFinite(height) || height <= 0) {
          stop();
          return;
        }
        current.frame = {
          x: pageX,
          y: pageY,
          height,
          offset: scroll?.readOffset() ?? 0,
        };
        current.target = from;
        setPreview({ from, slot: slots[from]! });
      },
    );
    if (edgeLease) {
      const tick = () => {
        if (
          state.current !== current ||
          !sameOverviewViewport(
            scroll?.readViewport() ?? undefined,
            current.viewport,
          )
        ) {
          if (state.current === current) stop();
          return;
        }
        if (current.point && current.frame) {
          edgeLease.edge(current.point.y);
          setTarget(current, current.point);
        }
        current.raf = requestAnimationFrame(tick);
      };
      current.raf = requestAnimationFrame(tick);
    }
    return true;
  };
  const setTarget = (current: Drag, point: NonNullable<Drag['point']>) => {
    const target = overviewDropTarget(current, point, width, scroll);
    if (target === current.target) return;
    current.target = target;
    setPreview(
      target === undefined
        ? undefined
        : { from: current.from, slot: current.slots[target]! },
    );
  };
  const update = (pointer: Pointer, drop: boolean) => {
    const current = state.current;
    if (!current) return;
    if (
      !focused ||
      pointer.identifier !== current.pointer ||
      pointer.touches.length > 1
    ) {
      stop();
      return;
    }
    const point = { x: pointer.pageX, y: pointer.pageY };
    current.point = point;
    if (!drop) {
      setTarget(current, point);
      return;
    }
    const target = overviewDropTarget(current, point, width, scroll);
    stop();
    if (target !== undefined)
      move(current.from, target, current.captured, current.viewport).catch(
        () => {},
      );
  };
  return {
    grid,
    preview,
    failed,
    begin,
    update,
    stop,
    invalidateGeometry,
    move,
    canStart: () => focused && !saving.current && !state.current,
  };
}
