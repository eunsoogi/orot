import { useState, type ReactNode } from 'react';
import type { ModalProps, ViewStyle } from 'react-native';
import {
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
  return (
    <SafeAreaProvider>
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
