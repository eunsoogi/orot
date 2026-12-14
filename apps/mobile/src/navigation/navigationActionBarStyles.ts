import { StyleSheet } from 'react-native';
import {
  NAVIGATION_ACTION_BOTTOM_PADDING,
  NAVIGATION_ACTION_TOP_PADDING,
} from './navigationLayout';
import { appSpacing } from '../layout/appSpacing';

/** The page and navigation groups share one overlay, with rail controls portal-mounted by UIKit. */
export const navigationActionBarStyles = StyleSheet.create({
  fill: { flex: 1 },
  bottomRow: {
    alignItems: 'center',
    flexDirection: 'row-reverse',
    gap: appSpacing.sm,
  },
  rootOnlyBottomRow: { justifyContent: 'center' },
  contextualFallbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  raisedPage: { alignSelf: 'flex-end' },
  trailingPage: { position: 'absolute', top: 0, zIndex: 1 },
  statusHost: { justifyContent: 'center', minHeight: 60 },
  measurementHost: {
    left: 0,
    opacity: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  /* eslint-disable orot-design/no-raw-color-literals -- Non-glass navigation fallback keeps its own rail palette (#191f28 / #f7f8fa, 15.6:1) switched by useColorScheme; moving it to appColors is a visual change. */
  statusText: { color: '#191f28', textAlign: 'center' },
  statusTextDark: { color: '#f7f8fa' },
  /* eslint-enable orot-design/no-raw-color-literals */
  host: { position: 'relative' },
  safeArea: {
    flexShrink: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: appSpacing.sm,
    paddingTop: NAVIGATION_ACTION_TOP_PADDING,
    paddingBottom: NAVIGATION_ACTION_BOTTOM_PADDING,
  },
  railHost: { overflow: 'visible', padding: 0 },
  railSurface: { height: '100%', width: '100%' },
  pageRail: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
});
