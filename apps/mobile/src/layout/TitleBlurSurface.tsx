import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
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
import { NativeGlassBackdrop } from './NativeGlassBackdrop';

/** Only a measured content owner may lend the passive title the outer window
 * gutters. The blur always spans the visible window width, behind any side
 * rail or neighbouring column; only a host at the content top also reaches up
 * through the top inset. */
function materialBleed(
  frame: NavigationContentFrame | null,
  host: NavigationGeometryRect | undefined,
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
    top: Math.abs(host.y - content.y) > 1 ? 0 : Math.min(0, top - host.y),
  };
}

/** A title host with one touch-transparent tapered blur behind its children.
 * The material reaches `reach` points below the host and, on a measured
 * content owner, bleeds to the window gutters. Reduce Transparency swaps
 * the blur for an opaque fill that stops `solidBottomInset` above its end. */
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
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const frame = useNavigationContentFrame();
  const [local, setLocal] = useState<{ width: number; height: number }>();
  const [proof, setProof] = useState<{
    frame: NavigationContentFrame;
    host: NavigationGeometryRect;
  }>();
  const measure = (event: LayoutChangeEvent) => {
    onLayout?.(event);
    const { width, height } = event.nativeEvent.layout;
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    )
      return;
    onHeight?.(height);
    setLocal(previous =>
      previous?.width === width && previous.height === height
        ? previous
        : { width, height },
    );
  };
  const lane = frame?.availableContentFrame;
  const fillsLane = local && lane && Math.abs(local.width - lane.width) <= 1;
  useEffect(() => {
    // A divided usable region can be narrower than the shared content frame,
    // and a full-width title can sit below the content top. Its actual window
    // position, never a guessed rail width or lane origin, owns bleed.
    if (!frame || !local) return;
    let current = true;
    ref.current?.measureInWindow((x, y, width, height) => {
      if (
        current &&
        Math.abs(width - local.width) <= 1 &&
        Math.abs(height - local.height) <= 1
      )
        setProof({ frame, host: { x, y, width, height } });
    });
    return () => {
      current = false;
    };
  }, [frame, local]);
  const measured =
    proof?.frame === frame &&
    proof?.host.width === local?.width &&
    proof?.host.height === local?.height
      ? proof?.host
      : undefined;
  // Until the native sample arrives, a lane-wide title is assumed at the lane
  // origin; the measured position replaces that assumption.
  const host =
    measured ?? (fillsLane ? { x: lane.x, y: lane.y, ...local } : undefined);
  const bleed = materialBleed(frame, host);
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={style}
      pointerEvents="box-none"
      testID={testID}
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.material, { bottom: -reach }, bleed]}
        testID={materialFrameTestID}
      >
        <NativeGlassBackdrop
          taperedMaterialHeight={(local?.height ?? initialHeight) + reach}
          solidTaperBottomInset={solidBottomInset}
          testID={materialTestID}
        />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  material: { position: 'absolute', top: 0, start: 0, end: 0 },
});
