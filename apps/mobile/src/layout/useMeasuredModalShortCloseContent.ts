import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import {
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type View,
} from 'react-native';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import type { NavigationGeometryRect as Rect } from '../navigation/navigationGeometry';
import {
  measureModalInlineCloseFrames,
  measureModalScrollCloseFrames,
} from './measureModalScrollCloseFrames';

export interface ModalShortCloseContentClearance {
  readonly occupied: Rect;
  readonly isCurrent: () => boolean;
}

export type ModalShortExternalBody =
  | { readonly kind: 'inline'; readonly host: ComponentRef<typeof View> }
  | { readonly kind: 'scroll'; readonly host: ComponentRef<typeof ScrollView> };

export interface ModalShortExternalContent {
  readonly heading: RefObject<ComponentRef<typeof View> | null>;
  readonly body: RefObject<ModalShortExternalBody | null>;
}

const finite = ({ x, y, width, height }: Rect) =>
  [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
const encloses = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** A scrollable, displaced or unbounded body owns its complete visible clip. */
export function useMeasuredModalShortCloseContent(
  enabled: boolean,
  key: unknown,
  external?: ModalShortExternalContent,
) {
  const {
    geometry,
    attachedWindowID,
    readingWindowID,
    presentationDetached,
    isReadingCurrent,
  } = useNavigationWindowObservation();
  const { fontScale } = useWindowDimensions();
  const root = useRef<ComponentRef<typeof View>>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const generation = useRef(0);
  const moved = useRef(false);
  const [revision, setRevision] = useState(0);
  const [measured, setMeasured] = useState<{
    owner: object;
    clearance: ModalShortCloseContentClearance;
  }>();
  const invalidate = useCallback(() => {
    setRevision(++generation.current);
  }, []);
  const replaceBody = useCallback(() => {
    moved.current = false;
    invalidate();
  }, [invalidate]);
  const onScroll = useCallback(
    ({
      nativeEvent: { contentOffset },
    }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const displaced = contentOffset.x !== 0 || contentOffset.y !== 0;
      if (moved.current === displaced) return;
      moved.current = displaced;
      invalidate();
    },
    [invalidate],
  );
  const owner = useMemo(
    () => ({ key, enabled, fontScale, geometry, revision, attachedWindowID }),
    [key, enabled, fontScale, geometry, revision, attachedWindowID],
  );

  useLayoutEffect(() => {
    const frame = geometry?.viewportBounds;
    const anchor = root.current;
    const source = external?.body.current;
    const leading = external?.heading.current;
    const body = external
      ? source?.kind === 'scroll'
        ? source.host
        : undefined
      : scroll.current;
    const inline = source?.kind === 'inline' ? source.host : undefined;
    if (
      !enabled ||
      !geometry ||
      !frame ||
      !attachedWindowID ||
      attachedWindowID !== readingWindowID ||
      presentationDetached ||
      !anchor ||
      (external && (!leading || !source)) ||
      (!body && !inline)
    )
      return;
    let live = true;
    const isCurrent = () =>
      live &&
      generation.current === revision &&
      (!external ||
        (external.body.current === source &&
          external.heading.current === leading)) &&
      isReadingCurrent(geometry);
    const accept: Parameters<typeof measureModalScrollCloseFrames>[2] = ({
      rootSize,
      clip,
      content,
      leading: heading,
    }) => {
      const localFrame = { ...frame, x: 0, y: 0 };
      if (
        !isCurrent() ||
        rootSize.width !== frame.width ||
        rootSize.height !== frame.height ||
        !finite(clip) ||
        !finite(content) ||
        !encloses(localFrame, clip) ||
        (leading &&
          (!heading || !finite(heading) || !encloses(localFrame, heading)))
      )
        return;
      const bottom =
        moved.current || !encloses(clip, content)
          ? clip.y + clip.height
          : content.y + content.height;
      const x = heading ? Math.min(clip.x, heading.x) : clip.x;
      const y = heading ? Math.min(clip.y, heading.y) : clip.y;
      setMeasured({
        owner,
        clearance: {
          occupied: {
            x: frame.x + x,
            y: frame.y + y,
            width: heading
              ? Math.max(clip.x + clip.width, heading.x + heading.width) - x
              : clip.width,
            height: heading
              ? Math.max(bottom, heading.y + heading.height) - y
              : bottom - y,
          },
          isCurrent,
        },
      });
    };
    if (inline && leading)
      measureModalInlineCloseFrames(anchor, inline, leading, accept);
    else if (body) {
      if (leading) measureModalScrollCloseFrames(anchor, body, accept, leading);
      else measureModalScrollCloseFrames(anchor, body, accept);
    }
    return () => {
      live = false;
    };
  }, [
    attachedWindowID,
    enabled,
    external,
    geometry,
    isReadingCurrent,
    owner,
    presentationDetached,
    readingWindowID,
    revision,
  ]);
  return {
    root,
    scroll,
    invalidate,
    replaceBody,
    onScroll,
    clearance:
      measured?.owner === owner && measured.clearance.isCurrent()
        ? measured.clearance
        : undefined,
  };
}

/** Reuse the measured inline content owner for titleless/centered sheets. */
export function useMeasuredModalInlineCloseContent(
  enabled: boolean,
  key: unknown,
) {
  const heading = useRef<ComponentRef<typeof View>>(null);
  const body = useRef<ModalShortExternalBody | null>(null);
  const external = useMemo(() => ({ heading, body }), []);
  const measured = useMeasuredModalShortCloseContent(enabled, key, external);
  const { replaceBody } = measured;
  const bind = useCallback(
    (host: ComponentRef<typeof View> | null) => {
      heading.current = host;
      body.current = host ? { kind: 'inline', host } : null;
      replaceBody();
    },
    [replaceBody],
  );
  return { ...measured, bind };
}

/** Geometry-only port supplied to existing, never nested, modal scroll owners. */
export type ModalShortCloseScrollMeasure = Pick<
  ReturnType<typeof useMeasuredModalShortCloseContent>,
  'scroll' | 'invalidate' | 'onScroll'
>;
