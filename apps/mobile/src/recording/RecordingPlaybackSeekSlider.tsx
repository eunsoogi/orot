import { useLayoutEffect, useRef } from 'react';
import { AppSliderSurface } from '../layout/AppSliderSurface';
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
    accessibilityLabel: t('recording.library.seekAudio'),
    accessibilityValue: {
      min: 0,
      max: maximum,
      now: value,
      text: formatRecordingDuration(value),
    },
    onAccessibilityAction(event: { nativeEvent: { actionName: string } }) {
      const action = event.nativeEvent.actionName;
      if (action === 'increment' || action === 'decrement')
        commit(value + (action === 'increment' ? 5000 : -5000));
    },
  };
  if (!NativeAppSlider) return null;
  return (
    // Native owns the thumb until touch ends; the common surface owns adjustable actions.
    <AppSliderSurface
      {...adjustable}
      testID="recording-playback-seek"
      thumbTestID="recording-playback-thumb"
      range={{
        minimum: 0,
        maximum,
        step: 0,
        releaseOnly: true,
        value,
        minimumTrackTintColor: appColors.primaryAction,
        onSeekComplete: event => commit(event.nativeEvent.position),
      }}
    />
  );
}
