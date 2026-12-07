import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  Animated,
  I18nManager,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  useNavigationContentFrame,
  type NavigationContentFrame,
} from '../navigation/navigationContentFrame';
import type { NavigationGeometryRect } from '../navigation/navigationGeometry';
import { appColors } from './appColors';
import { NativeGlassBackdrop } from './NativeGlassBackdrop';

/** Only a measured content owner may lend the passive title the outer window
 * gutters. The blur always spans the visible window width, behind any side
 * rail or neighbouring column; only a host at the content top also reaches up
 * through the top inset. */
function materialBleed(
  frame: NavigationContentFrame | null,
  host: NavigationGeometryRect | undefined,
  measuredY: boolean,
) {
  if (!frame || !host) return undefined;
  const {
    viewportFrame: viewport,
    windowFrame: window,
    availableContentFrame: content,
  } = frame;
  const left = Math.max(viewport.x, window.x);
  const right = Math.min(viewport.x + viewport.width, window.x + window.width);
  const top = Math.max(viewport.y, window.y);
  const bottom = Math.min(
    viewport.y + viewport.height,
    window.y + window.height,
  );
  if (
    ![left, right, top, bottom, host.x, host.y, host.width, host.height].every(
      Number.isFinite,
    ) ||
    host.width <= 0 ||
    host.height <= 0 ||
    host.x < left - 1 ||
    host.x + host.width > right + 1 ||
    host.y < top - 1 ||
    host.y + host.height > bottom + 1 ||
    host.x < content.x - 1 ||
    host.x + host.width > content.x + content.width + 1
  )
    return undefined;
  const bleedLeft = Math.min(0, left - host.x);
  const bleedRight = Math.min(0, host.x + host.width - right);
  return {
    start: I18nManager.isRTL ? bleedRight : bleedLeft,
    end: I18nManager.isRTL ? bleedLeft : bleedRight,
    // An assumed position never reaches up: a title below the content top
    // would otherwise cover the space above it until the sample arrives.
    top:
      !measuredY || Math.abs(host.y - content.y) > 1
        ? 0
        : Math.min(0, top - host.y),
  };
}

/** Bound for following an ancestor move that commits nothing to this host. */
export const titleBlurResampleMs = 250;

/** A title host with one touch-transparent tapered blur behind its children.
 * The material reaches `reach` points below the host and, on a measured
 * content owner, bleeds to the window gutters. Reduce Transparency swaps
 * the blur for an opaque canvas fill that stops `solidBottomInset` above its
 * end. The blur is colorless: over an empty canvas it changes nothing. */
export function TitleBlurSurface({
  children,
  style,
  testID,
  materialFrameTestID,
  materialTestID,
  initialHeight,
  reach,
  solidBottomInset,
  onLayout,
  onHeight,
  materialTranslateY,
}: {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly materialFrameTestID?: string;
  readonly materialTestID?: string;
  /** Taper height basis before the host's first layout. */
  readonly initialHeight: number;
  readonly reach: number;
  readonly solidBottomInset: number;
  /** Every layout event, unfiltered. */
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  /** Only finite, positive host heights. */
  readonly onHeight?: (height: number) => void;
  /** Moves only the material, e.g. with a heading that scrolls in a clipping
   * scroll view, so the measured host position stays put. */
  readonly materialTranslateY?: Animated.AnimatedNode;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const frame = useNavigationContentFrame();
  // The parent-relative position is kept so a pure move still remeasures.
  const [local, setLocal] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>();
  const [proof, setProof] = useState<{
    frame: NavigationContentFrame;
    local: { x: number; y: number; width: number; height: number };
    host: NavigationGeometryRect;
  }>();
  const measure = (event: LayoutChangeEvent) => {
    onLayout?.(event);
    const { x, y, width, height } = event.nativeEvent.layout;
    if (
      ![x, y].every(Number.isFinite) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    )
      return;
    onHeight?.(height);
    setLocal(previous =>
      previous?.x === x &&
      previous.y === y &&
      previous.width === width &&
      previous.height === height
        ? previous
        : { x, y, width, height },
    );
  };
  const lane = frame?.availableContentFrame;
  const fillsLane = local && lane && Math.abs(local.width - lane.width) <= 1;
  const sample = useRef<() => void>(() => {});
  sample.current = () => {
    // A divided usable region can be narrower than the shared content frame,
    // and a full-width title can sit below the content top. Its actual window
    // position, never a guessed rail width or lane origin, owns bleed.
    if (!frame || !local) return;
    ref.current?.measureInWindow((x, y, width, height) => {
      if (
        !mounted.current ||
        Math.abs(width - local.width) > 1 ||
        Math.abs(height - local.height) > 1
      )
        return;
      setProof(previous =>
        previous?.frame === frame &&
        previous.local === local &&
        previous.host.x === x &&
        previous.host.y === y &&
        previous.host.width === width &&
        previous.host.height === height
          ? previous
          : { frame, local, host: { x, y, width, height } },
      );
    });
  };
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  // Remeasure after every commit: an ancestor can move this host (a new top
  // obstruction, a reflowed column) without a layout event on the host itself.
  // The sample is stored only when it changed, so a steady host settles.
  useEffect(() => sample.current());
  // An ancestor can also move with no commit here at all (a memoized subtree
  // under a restyled parent). A slow resample bounds that to one interval.
  useEffect(() => {
    if (!frame || !local) return;
    const timer = setInterval(() => sample.current(), titleBlurResampleMs);
    return () => clearInterval(timer);
  }, [frame, local]);
  const measured =
    proof?.frame === frame && proof.local === local ? proof.host : undefined;
  // Until the native sample arrives, a lane-wide title borrows the lane's
  // horizontal edges only; its upward reach waits for the measured position.
  const host =
    measured ??
    (fillsLane
      ? { x: lane.x, y: lane.y, width: local.width, height: local.height }
      : undefined);
  const bleed = materialBleed(frame, host, measured !== undefined);
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={style}
      pointerEvents="box-none"
      testID={testID}
    >
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.material,
          { bottom: -reach },
          bleed,
          materialTranslateY && {
            transform: [{ translateY: materialTranslateY }],
          },
        ]}
        testID={materialFrameTestID}
      >
        <NativeGlassBackdrop
          taperedMaterialHeight={(local?.height ?? initialHeight) + reach}
          solidTaperBottomInset={solidBottomInset}
          // Every title sits on the shared screen canvas; the blur adds no
          // color or brightness to it in either appearance.
          canvasColor={appColors.background}
          testID={materialTestID}
        />
      </Animated.View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  material: { position: 'absolute', top: 0, start: 0, end: 0 },
});
