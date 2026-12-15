import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { GlassIconButton } from '../layout/GlassIconButton';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import RecordingWaveform from './RecordingWaveform';
import { recordingSessionStyles as styles } from './RecordingSessionPanel.styles';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { recordingControlStyles } from './RecordingControls.styles';
import { recordingStatusLabel } from './recordingStatusLabel';
import {
  formatRecordingDuration,
  type RecordingStatus,
} from './recordingTypes';

/** Keep the readable status separate so large text can scroll while Start and Stop stay fixed. */
export default function RecordingSessionPanel({
  status,
  retryStop,
  durationMs,
  amplitude,
  compact,
  children,
}: {
  status: RecordingStatus;
  retryStop?: boolean;
  durationMs: number;
  amplitude?: number;
  compact: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={styles.panel} testID="recording-session-panel">
      <View style={[styles.session, compact && styles.compactSession]}>
        <View style={recordingControlStyles.recordingStatus}>
          {status === 'recording' ? (
            <View style={recordingControlStyles.liveDot} />
          ) : null}
          <Text
            accessibilityLiveRegion="polite"
            style={[
              styles.status,
              status === 'recording' ? recordingControlStyles.liveStatus : null,
            ]}
            testID="recording-status"
          >
            {retryStop
              ? t('recording.status.pendingSave')
              : recordingStatusLabel(status)}
          </Text>
        </View>
        <Text
          accessibilityLabel={t('recording.duration', {
            duration: formatRecordingDuration(durationMs),
          })}
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[styles.duration, compact && styles.compactDuration]}
          testID="recording-duration"
        >
          {formatRecordingDuration(durationMs)}
        </Text>
        {!compact && (
          <RecordingWaveform
            amplitude={amplitude}
            durationMs={durationMs}
            status={status}
          />
        )}
      </View>
      {children}
    </View>
  );
}

/** One microphone starts or stops a take. A smaller action changes only pause or resume state. */
export function RecordingSessionActions({
  status,
  consentAcknowledged,
  controlsBusy,
  sourceRetryPending,
  retryStop,
  onStart,
  onPause,
  onResume,
  onStop,
  compact,
}: {
  status: RecordingStatus;
  consentAcknowledged: boolean;
  controlsBusy: boolean;
  sourceRetryPending: boolean;
  retryStop?: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => Promise<void>;
  compact: boolean;
}) {
  // Stop already closed the recorder. This action retries publication only.
  if (retryStop) {
    return (
      <AppButton
        title={t('recording.retrySave')}
        testID="recording-retry-stop"
        disabled={controlsBusy || sourceRetryPending}
        onPress={onStop}
      />
    );
  }
  return (
    <View style={styles.actions}>
      <Pressable
        accessibilityLabel={
          status === 'idle' || status === 'completed'
            ? t('recording.start')
            : t('recording.stop')
        }
        accessibilityRole="button"
        accessibilityState={{
          disabled:
            controlsBusy ||
            sourceRetryPending ||
            ((status === 'idle' || status === 'completed') &&
              !consentAcknowledged),
        }}
        disabled={
          controlsBusy ||
          sourceRetryPending ||
          ((status === 'idle' || status === 'completed') &&
            !consentAcknowledged)
        }
        onPress={status === 'idle' || status === 'completed' ? onStart : onStop}
        style={[styles.microphone, compact && styles.compactMicrophone]}
        testID="recording-microphone-control"
      >
        <View
          style={[
            styles.microphoneInner,
            compact && styles.compactMicrophoneInner,
          ]}
        >
          {/* The microphone is the recording control's prominent mark, so it keeps an explicit larger size. */}
          <AppSymbol name="mic.fill" size={52} color={appColors.onPrimary} />
        </View>
      </Pressable>
      {status === 'recording' ? (
        <GlassIconButton
          accessibilityLabel={t('recording.pauseAccessibility')}
          accessibilityRole="button"
          accessibilityState={{ disabled: controlsBusy }}
          disabled={controlsBusy}
          onPress={onPause}
          style={[
            styles.secondaryAction,
            compact && styles.compactSecondaryAction,
          ]}
          testID="recording-pause"
          symbolName="pause.fill"
        />
      ) : status === 'paused' || status === 'interrupted' ? (
        <GlassIconButton
          accessibilityLabel={t('recording.resume')}
          accessibilityRole="button"
          accessibilityState={{ disabled: controlsBusy }}
          disabled={controlsBusy}
          onPress={onResume}
          style={[
            styles.secondaryAction,
            compact && styles.compactSecondaryAction,
          ]}
          testID="recording-resume"
          symbolName="play.fill"
        />
      ) : null}
    </View>
  );
}
