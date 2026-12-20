import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { I18nManager, type LayoutChangeEvent, type View } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { floatingModalActionTarget } from '../layout/FloatingModalActionHeader';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from '../navigation/navigationGeometry';

export type ClassificationReaderCloseBand = Readonly<{
  width: number;
  height: number;
  /** Measured stage geometry above the first existing circle and caption. */
  emptyTop: number;
}>;

type Host = ComponentRef<typeof View>;
const target = floatingModalActionTarget;

function contains(
  outer: NavigationGeometryRect,
  inner: NavigationGeometryRect,
) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function overlaps(a: NavigationGeometryRect, b: NavigationGeometryRect) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function clearBandFits(
  geometry: NavigationGeometrySnapshot,
  owner: NavigationGeometryRect,
  stage: ClassificationReaderCloseBand,
) {
  const frame = geometry.viewportBounds ?? geometry.windowBounds;
  const safe = geometry.safeAreaFrame;
  const safeLeft = Math.max(frame.x, safe.x);
  const safeTop = Math.max(frame.y, safe.y);
  const safeRight = Math.min(frame.x + frame.width, safe.x + safe.width);
  const safeBottom = Math.min(frame.y + frame.height, safe.y + safe.height);
  if (
    ![
      owner.x,
      owner.y,
      owner.width,
      owner.height,
      stage.width,
      stage.height,
      stage.emptyTop,
    ].every(Number.isFinite) ||
    owner.width < target + 2 * pageHeadingHorizontalInset ||
    owner.height < target ||
    Math.abs(owner.x - (safeLeft - frame.x + appSpacing.lg)) > 1 ||
    Math.abs(owner.y - (safeTop - frame.y)) > 1 ||
    Math.abs(owner.width - (safeRight - safeLeft - 2 * appSpacing.lg)) > 1 ||
    Math.abs(owner.height - (safeBottom - safeTop)) > 1 ||
    stage.height > owner.height + 1 ||
    // The measured stage may include the old header guard or may have already
    // reclaimed those 44 points. Either way it must belong to this body.
    stage.height < owner.height - target - 1 ||
    Math.abs(stage.width - owner.width) > 1 ||
    stage.emptyTop < target + appSpacing.xs
  )
    return false;
  const safeTarget = {
    x:
      frame.x +
      owner.x +
      (I18nManager.isRTL
        ? pageHeadingHorizontalInset
        : owner.width - pageHeadingHorizontalInset - target),
    y: frame.y + owner.y,
    width: target,
    height: target,
  };
  return (
    geometry.usableRegions.some(usable => contains(usable, safeTarget)) &&
    (!geometry.dockedKeyboardFrame ||
      !overlaps(safeTarget, geometry.dockedKeyboardFrame))
  );
}

/** Measures the existing empty band, never shrinks the action or clears a shared rail. */
export function useClassificationReaderCloseBand(
  stage?: ClassificationReaderCloseBand,
) {
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const root = useRef<Host>(null);
  const host = useRef<Host>(null);
  const [measured, setMeasured] = useState<{
    key: string;
    rect: NavigationGeometryRect;
  }>();
  const viewport = geometry?.viewportBounds ?? geometry?.windowBounds;
  const key =
    geometry &&
    viewport &&
    attachedWindowID &&
    readingWindowID === attachedWindowID &&
    !presentationDetached &&
    geometry.reservedRegionsSupported &&
    !geometry.hingeObservationPending &&
    geometry.navigationSide !== 'left' &&
    geometry.navigationSide !== 'right' &&
    (geometry.hasHinge === false || geometry.navigationSide === 'bottom')
      ? JSON.stringify([
          attachedWindowID,
          epoch,
          viewport,
          geometry.safeAreaFrame,
        ])
      : undefined;

  useLayoutEffect(() => {
    if (!key || !root.current) return;
    let live = true;
    // UIKit may report attachment after layout; obtain a fresh owner receipt
    // from the same mounted view instead of inheriting the launch viewport.
    host.current?.measureLayout?.(root.current, (x, y, width, height) => {
      if (live && isCurrent(epoch))
        setMeasured({ key, rect: { x, y, width, height } });
    });
    return () => {
      live = false;
    };
  }, [epoch, isCurrent, key]);

  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    // The unpositioned SafeAreaView fills root; this child's native offsets
    // include that SafeAreaView's actual safe-area + horizontal padding.
    if (key && isCurrent(epoch)) setMeasured({ key, rect: layout });
  };
  return {
    root,
    host,
    onLayout,
    fits: Boolean(
      geometry &&
      stage &&
      measured &&
      measured.key === key &&
      isCurrent(epoch) &&
      clearBandFits(geometry, measured.rect, stage),
    ),
  };
}
