import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import RecordingSessionPanel, {
  RecordingSessionActions,
} from './RecordingSessionPanel';
import { appSpacing } from '../layout/appSpacing';

type RecordingCaptureSession = Omit<
  ComponentProps<typeof RecordingSessionActions>,
  'compact'
> &
  Pick<
    ComponentProps<typeof RecordingSessionPanel>,
    'durationMs' | 'amplitude'
  >;

import { NavigationRouteFloatingHeaderHost } from '../navigation/NavigationRouteFloatingHeader';
import { createNavigationHeaderScroll } from '../navigation/createNavigationHeaderScroll';

import { RecordingReadingHeaderContext } from './recordingReadingHeaderContext';

/** Reserve a fixed action row when accessibility text can overflow the portrait reading area. */
export function RecordingCaptureLayout({
  header,
  session,
  secondary,
  testID,
  edge,
}: {
  header: ReactNode;
  session: RecordingCaptureSession;
  secondary: ReactNode;
  testID: string;
  /** The pinned reading scroll fills the route lane, so it reuses its outer edge. */
  edge?: ReturnType<typeof useNavigationEdgeVerticalScroll>;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const wide = width > height && width >= 600;
  const pinActions = width <= height && fontScale >= 2;
  const compact = width < 375 || height < 700 || fontScale > 1.2;
  const { durationMs, amplitude, ...actionProps } = session;
  const actions = (
    <RecordingSessionActions {...actionProps} compact={compact} />
  );
  const primary = (
    <RecordingSessionPanel
      status={session.status}
      retryStop={session.retryStop}
      durationMs={durationMs}
      amplitude={amplitude}
      compact={compact}
    >
      {pinActions ? null : actions}
    </RecordingSessionPanel>
  );
  if (pinActions) {
    return (
      <View style={[styles.frame, styles.narrow]} testID={testID}>
        {/* Scroll the full consent copy in its own viewport so it cannot cover the microphone. */}
        <RecordingCaptureReading edge={edge}>
          {header}
          {primary}
          {secondary}
        </RecordingCaptureReading>
        {actions}
      </View>
    );
  }
  return (
    <>
      {header}
      <View
        style={[styles.frame, wide ? styles.wide : styles.narrow]}
        testID={testID}
      >
        <View style={[styles.panel, wide && styles.widePanel]}>{primary}</View>
        <View style={[styles.panel, wide && styles.widePanel]}>
          {secondary}
        </View>
      </View>
    </>
  );
}

/** The header's measured scroll belongs to this mounted native viewport. */
function RecordingCaptureReading({
  children,
  edge,
}: {
  children: ReactNode;
  edge?: ReturnType<typeof useNavigationEdgeVerticalScroll>;
}) {
  const [scroll] = useState(createNavigationHeaderScroll);
  return (
    <RecordingReadingHeaderContext.Provider value>
      <NavigationRouteFloatingHeaderHost scroll={scroll}>
        <ScrollView
          {...edge?.indicatorProps}
          onScroll={scroll.onScroll}
          scrollEventThrottle={16}
          style={[styles.reading, edge?.scrollViewStyle]}
          contentContainerStyle={[styles.readingContent, edge?.contentStyle]}
          testID="recording-capture-reading-scroll"
        >
          {children}
        </ScrollView>
      </NavigationRouteFloatingHeaderHost>
    </RecordingReadingHeaderContext.Provider>
  );
}

const styles = StyleSheet.create({
  wide: { flexDirection: 'row' },
  widePanel: { flex: 1, flexBasis: 0 },
  narrow: { flexDirection: 'column' },
  reading: { flex: 1, minHeight: 0, overflow: 'hidden' },
  readingContent: { gap: appSpacing.lg },
  frame: {
    flex: 1,
    minHeight: 0,
    gap: appSpacing.md,
    justifyContent: 'center',
    alignItems: 'stretch',
  },
  panel: {
    flexShrink: 1,
    flexBasis: 'auto',
    minWidth: 0,
    justifyContent: 'center',
  },
});
