import { useContext, useState, type ReactNode } from 'react';
import { useWindowDimensions, type ModalProps } from 'react-native';
import {
  SafeAreaInsetsContext,
  SafeAreaProvider,
} from 'react-native-safe-area-context';
import { NavigationGeometryProvider } from '../navigation/NavigationGeometryProvider';
import {
  measuredModalStyle,
  usePreserveMeasuredModalPresenter,
} from './useRailPreservingModal';

export const fullWindowOrientations: ModalProps['supportedOrientations'] = [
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
  const preserve = usePreserveMeasuredModalPresenter();
  const [fullWindow] = useState(() => preserve);
  const modalProps: Pick<
    ModalProps,
    'presentationStyle' | 'supportedOrientations'
  > = {
    presentationStyle: measuredModalStyle(fullWindow),
    supportedOrientations: fullWindow ? fullWindowOrientations : undefined,
  };
  return { fullWindow, modalProps };
}
