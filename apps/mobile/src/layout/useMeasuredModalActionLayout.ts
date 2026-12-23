import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  I18nManager,
  useWindowDimensions,
  type LayoutChangeEvent,
  type View,
} from 'react-native';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import type { NavigationGeometryRect as Rect } from '../navigation/navigationGeometry';
import { sameFrame } from '../navigation/navigationViewportMeasurement';
import {
  measuredModalActionLayout,
  modalStockDockIsUnobstructed,
  modalBodyTopClearanceMatches,
  type ModalBodyTopClearance,
} from './measuredModalActionLayout';

type FrameName = 'host' | 'body' | 'heading';

/** Retire a physical aperture when either native attachment or its natural
 * layout changes. Never use the dock's induced body height as new top space. */
export function useMeasuredModalActionLayout(
  enabled: boolean,
  hasHeading: boolean,
  count: number,
  gutter: number,
  bodyTopClearance?: ModalBodyTopClearance,
) {
  const observation = useNavigationWindowObservation();
  const { geometry, attachedWindowID, readingWindowID } = observation;
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const { fontScale } = useWindowDimensions();
  const host = useRef<ComponentRef<typeof View>>(null);
  const body = useRef<ComponentRef<typeof View>>(null);
  const heading = useRef<ComponentRef<typeof View>>(null);
  const generation = useRef(0);
  const [revision, setRevision] = useState(0);
  const reported = useRef<Partial<Record<FrameName, Rect>>>({});
  const clearanceWidth = bodyTopClearance?.width;
  const clearanceHeight = bodyTopClearance?.height;
  const clearanceTop = bodyTopClearance?.emptyTop;
  const interior = useMemo(
    () =>
      clearanceWidth === undefined ||
      clearanceHeight === undefined ||
      clearanceTop === undefined
        ? undefined
        : {
            width: clearanceWidth,
            height: clearanceHeight,
            emptyTop: clearanceTop,
          },
    [clearanceWidth, clearanceHeight, clearanceTop],
  );
  const owner = useMemo(
    () => ({
      geometry,
      epoch,
      enabled,
      hasHeading,
      count,
      gutter,
      fontScale,
      revision,
      interior,
    }),
    [
      geometry,
      epoch,
      enabled,
      hasHeading,
      count,
      gutter,
      fontScale,
      revision,
      interior,
    ],
  );
  const [sample, setSample] = useState<{
    owner: typeof owner;
    layout: NonNullable<ReturnType<typeof measuredModalActionLayout>>;
  }>();
  // An intrinsic child grows when a settled top removes its bottom dock.
  // During that same-window remeasurement, keep the dock absent rather than
  // shrinking the child back and oscillating before it reports its new size.
  const keepDockFree = Boolean(
    interior &&
    sample?.layout.top &&
    sample.owner.geometry === geometry &&
    sample.owner.epoch === epoch &&
    sample.owner.enabled === enabled,
  );
  const current = useRef<typeof owner | undefined>(undefined);
  const owns = useCallback(
    () =>
      current.current === owner &&
      generation.current === revision &&
      isCurrent(epoch) &&
      !observation.presentationDetached &&
      observation.isReadingCurrent(geometry),
    [owner, revision, isCurrent, epoch, observation, geometry],
  );
  useLayoutEffect(() => {
    current.current = owner;
    const anchor = host.current;
    const content = body.current;
    const title = heading.current;
    if (
      !enabled ||
      !geometry ||
      !attachedWindowID ||
      attachedWindowID !== readingWindowID ||
      geometry.hingeObservationPending ||
      !anchor ||
      !content ||
      (hasHeading && !title) ||
      !owns()
    )
      return;
    let live = true;
    let window: Rect | undefined,
      clip: Rect | undefined,
      leading: Rect | undefined;
    const publish = () => {
      if (!live || !owns() || !window || !clip || (hasHeading && !leading))
        return;
      const translate = (rect: Rect) => ({
        ...rect,
        x: rect.x + window!.x,
        y: rect.y + window!.y,
      });
      const translatedBody = translate(clip);
      if (
        keepDockFree &&
        interior &&
        !modalBodyTopClearanceMatches(translatedBody, interior)
      )
        return;
      const layout = measuredModalActionLayout(
        {
          host: window,
          body: translatedBody,
          heading: leading && translate(leading),
          bodyTopClearance: interior,
        },
        geometry,
        count,
        gutter,
        I18nManager.isRTL,
      );
      if (layout) setSample({ owner, layout });
    };
    anchor.measureInWindow((x, y, width, height) => {
      window = { x, y, width, height };
      publish();
    });
    content.measureLayout(anchor, (x, y, width, height) => {
      clip = { x, y, width, height };
      publish();
    });
    title?.measureLayout(anchor, (x, y, width, height) => {
      leading = { x, y, width, height };
      publish();
    });
    return () => {
      live = false;
    };
  }, [
    owner,
    enabled,
    geometry,
    attachedWindowID,
    readingWindowID,
    hasHeading,
    count,
    gutter,
    owns,
    interior,
    keepDockFree,
  ]);
  const onLayout =
    (name: FrameName) =>
    ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      // Removing a bottom dock expands height alone. The top proof never
      // depends on that height, so do not retract it and oscillate.
      const frame =
        name === 'body' && !interior
          ? { ...layout, height: layout.height > 0 ? 1 : 0 }
          : layout;
      if (reported.current[name] && sameFrame(reported.current[name]!, frame))
        return;
      reported.current[name] = frame;
      setRevision(++generation.current);
    };
  const layout = sample?.owner === owner && owns() ? sample.layout : undefined;
  const canUseStockDock =
    !keepDockFree &&
    !observation.presentationDetached &&
    attachedWindowID === readingWindowID &&
    modalStockDockIsUnobstructed(geometry);
  return {
    canUseStockDock,
    stockIsCurrent: () =>
      canUseStockDock &&
      generation.current === revision &&
      isCurrent(epoch) &&
      observation.isReadingCurrent(geometry),
    host,
    body,
    heading,
    onLayout,
    layout,
    isCurrent: owns,
    width: reported.current.host?.width,
  };
}
