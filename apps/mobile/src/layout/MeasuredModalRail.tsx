import { useContext, useState, type ReactNode } from 'react';
import {
  useWindowDimensions,
  type ModalProps,
  type ViewStyle,
} from 'react-native';
import {
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { NavigationGeometryProvider } from '../navigation/NavigationGeometryProvider';
import { NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT } from '../navigation/navigationRootLayout';
import { usePhotoViewerRail } from './usePhotoViewerRail';

const fullWindowOrientations: ModalProps['supportedOrientations'] = [
  'portrait',
  'portrait-upside-down',
  'landscape-left',
  'landscape-right',
];

export function MeasuredModalGeometry({
  children,
}: {
  readonly children: ReactNode;
}) {
  const parentInsets = useContext(SafeAreaInsetsContext);
  const { width, height } = useWindowDimensions();
  // A standalone modal must mount its inline contents before its first native
  // safe-area event. This initial view layout cannot admit a physical rail.
  const initialMetrics =
    parentInsets == null
      ? {
          frame: { x: 0, y: 0, width, height },
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
        }
      : undefined;
  return (
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <NavigationGeometryProvider>{children}</NavigationGeometryProvider>
    </SafeAreaProvider>
  );
}

/** A route measurement may choose the UIKit style once, never position modal controls. */
export function useMeasuredModalPresentation() {
  const routeRail = usePhotoViewerRail({ top: 0, bottom: 0 });
  const [fullWindow] = useState(() => Boolean(routeRail));
  const modalProps: Pick<
    ModalProps,
    'presentationStyle' | 'supportedOrientations'
  > = {
    presentationStyle: fullWindow ? 'fullScreen' : 'pageSheet',
    supportedOrientations: fullWindow ? fullWindowOrientations : undefined,
  };
  return { fullWindow, modalProps };
}

/** Read only the active modal viewport; an unmeasured or hosted compact sheet stays inline. */
export function useMeasuredModalCloseRail(gutter: number, fullWindow = true) {
  const rail = usePhotoViewerRail(useSafeAreaInsets());
  if (!fullWindow || !rail) return;
  const width = rail.controlWidth - rail.edge;
  const physicalEdge =
    rail.side === 'left' ? rail.edge : rail.laneWidth - rail.controlWidth;
  if (width <= 0 || physicalEdge < 0) return;
  const control: ViewStyle = {
    position: 'absolute',
    [rail.side]: physicalEdge,
    top: rail.top,
    width,
    height: NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  };
  const content: ViewStyle = {
    [rail.side === 'left' ? 'paddingLeft' : 'paddingRight']:
      rail.laneWidth + gutter,
  };
  return { control, content };
}
