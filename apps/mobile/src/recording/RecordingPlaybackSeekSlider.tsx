import { useLayoutEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { NativeAppSlider } from '../layout/NativeAppSlider';
import { appColors } from '../layout/appColors';
import { formatRecordingDuration } from './recordingTypes';

/** One scrollable native slider; clock events remain authoritative after a gesture. */
export function RecordingPlaybackSeekSlider({
  maximum,
  position,
  seek,
}: {
  readonly maximum: number;
  readonly position: number;
  readonly seek: (positionMs: number) => void;
}) {
  const current = useRef(false);
  useLayoutEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  const clamp = (value: number) => Math.max(0, Math.min(value, maximum));
  const value = clamp(position);
  const commit = (next: number) => {
    if (current.current && Number.isFinite(next)) seek(clamp(next));
  };

  const adjustable = {
    accessible: true,
    accessibilityRole: 'adjustable' as const,
    accessibilityLabel: t('recording.library.seekAudio'),
    accessibilityValue: {
      min: 0,
      max: maximum,
      now: value,
      text: formatRecordingDuration(value),
    },
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction(event: { nativeEvent: { actionName: string } }) {
      const action = event.nativeEvent.actionName;
      if (action === 'increment' || action === 'decrement')
        commit(value + (action === 'increment' ? 5000 : -5000));
    },
  };
  if (!NativeAppSlider) return null;
  return (
    <View {...adjustable} testID="recording-playback-seek">
      {/* Native owns the thumb until touch ends. React gets no per-frame
          changes, and the separate adjustable element avoids double actions. */}
      <NativeAppSlider
        style={styles.slider}
        minimum={0}
        maximum={maximum}
        step={0}
        releaseOnly
        value={value}
        minimumTrackTintColor={appColors.primaryAction}
        accessible={false}
        accessibilityElementsHidden
        onSeekComplete={event => commit(event.nativeEvent.position)}
        testID="recording-playback-thumb"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  slider: { width: '100%', minHeight: 44 },
});
