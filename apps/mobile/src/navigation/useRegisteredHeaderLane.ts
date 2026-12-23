import {
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import type { View } from 'react-native';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { floatingSettingsTarget } from './NavigationTopChrome';
import type { NavigationGeometryRect } from './navigationGeometry';
import {
  includePinnedHeadingGutter,
  validHeaderRect,
  type RegisteredHeaderLane,
  type RegisteredHeaderLaneReporter,
} from './navigationRegisteredHeaderLane';

/** Read the donated band against the actual content ancestor. Its local
 * coordinates remain stable while the old viewport-wide strip is retired. */
export function useRegisteredHeaderLane(
  ownerKey: string | undefined,
  bounds: NavigationGeometryRect | undefined,
) {
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const { attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const detached = presentationDetached || attachedWindowID !== readingWindowID;
  // A new UIKit window can have identical geometry. Keep tokenless ordinary
  // measurements possible, but never reuse the prior attached window's lane.
  const attachmentKey = `${epoch}:${attachedWindowID !== undefined}`;
  const content = useRef<ComponentRef<typeof View>>(null);
  const current = useRef<object | null>(null);
  const request = useRef(0);
  const [measurement, setMeasurement] = useState<{
    owner: object;
    request: number;
    lane: RegisteredHeaderLane;
  }>();
  const {
    x: boundsX,
    y: boundsY,
    width: boundsWidth,
    height: boundsHeight,
  } = bounds ?? {};
  const owner = useMemo(
    () => ({
      ownerKey,
      boundsX,
      boundsY,
      boundsWidth,
      boundsHeight,
      attachmentKey,
      detached,
      isCurrent,
    }),
    [
      ownerKey,
      boundsX,
      boundsY,
      boundsWidth,
      boundsHeight,
      attachmentKey,
      detached,
      isCurrent,
    ],
  );
  current.current = owner;
  const report = useMemo<RegisteredHeaderLaneReporter | undefined>(() => {
    if (!ownerKey || boundsWidth === undefined || detached) return;
    return (band, title, topGutter, probe) => {
      if (
        !isCurrent(epoch) ||
        current.current !== owner ||
        !band.current ||
        !content.current
      )
        return;
      const id = ++request.current;
      let alive = true;
      band.current.measureLayout(content.current, (x, y, width, height) => {
        const frame = { x, y, width, height };
        if (
          !isCurrent(epoch) ||
          !alive ||
          id !== request.current ||
          owner !== current.current ||
          !validHeaderRect(frame) ||
          (probe !== undefined &&
            (Math.abs(x) > 0.5 || Math.abs(width - boundsWidth) > 0.5)) ||
          !validHeaderRect(title) ||
          title.x < 0 ||
          title.y < 0 ||
          title.x + title.width > width + 0.5 ||
          title.y + title.height > height + 0.5
        )
          return;
        setMeasurement({
          owner,
          request: id,
          lane: {
            ...includePinnedHeadingGutter(
              frame,
              title,
              floatingSettingsTarget,
              topGutter,
            ),
            isCurrent: () =>
              alive &&
              id === request.current &&
              owner === current.current &&
              isCurrent(epoch),
            ...(probe === undefined ? {} : { probe }),
          },
        });
      });
      return () => {
        alive = false;
        if (current.current === owner)
          setMeasurement(previous =>
            previous?.request === id ? undefined : previous,
          );
      };
    };
  }, [owner, ownerKey, boundsWidth, detached, epoch, isCurrent]);
  const binding = useMemo(
    () => (report ? { attachmentKey, report } : undefined),
    [attachmentKey, report],
  );
  return {
    content,
    binding,
    lane:
      !detached && isCurrent(epoch) && measurement?.owner === owner
        ? measurement.lane
        : undefined,
  };
}
