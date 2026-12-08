import type { ComponentProps, ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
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

/** Reserve a fixed action row when accessibility text can overflow the portrait reading area. */
export function RecordingCaptureLayout({
  header,
  session,
  secondary,
  testID,
}: {
  header: ReactNode;
  session: RecordingCaptureSession;
  secondary: ReactNode;
  testID: string;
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
        <ScrollView
          style={styles.reading}
          contentContainerStyle={styles.readingContent}
          testID="recording-capture-reading-scroll"
        >
          {header}
          {primary}
          {secondary}
        </ScrollView>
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
