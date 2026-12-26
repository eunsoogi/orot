import { StyleSheet } from 'react-native';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from '../navigation/navigationRootLayout';

export const fullScreenPhotoViewerStyles = StyleSheet.create({
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Photos are viewed on a fixed black stage in both appearances.
  screen: { flex: 1, backgroundColor: '#000' },
  compactSurface: { width: 72 },
  railSurface: { height: '100%', padding: 0 },
  fallbackClose: { alignItems: 'flex-end' },
  fallbackRail: { gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING },
  controlsSide: { position: 'absolute', top: 0, bottom: 0 },
  controlsLeft: { left: 0, alignItems: 'flex-start' },
  controlsRight: { right: 0, alignItems: 'flex-end' },
  compactBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  compactFallback: {
    width: undefined,
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  },
  stage: { flex: 1, minWidth: 0, minHeight: 0 },
});
