import {
  Pressable,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { formatRecordedAt } from './formatRecordedAt';
import { formatRecordingDuration } from './recordingTypes';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';

/** A shared recording face never owns reads or playback. Only the browse owner can supply Play. */
export function RecordingLibraryRowFace({
  id,
  title,
  at,
  durationMs,
  dateLabel,
  review,
  reviewBadge,
  reviewText,
  disabled,
  onOpen,
  onPlay,
  opens = true,
  label,
  hint,
  testID,
  accessibilityActions,
}: {
  readonly id: string;
  readonly title: string;
  readonly at: string;
  readonly dateLabel?: string;
  readonly durationMs: number | null;
  readonly review?: string;
  readonly reviewBadge?: StyleProp<ViewStyle>;
  readonly reviewText?: StyleProp<TextStyle>;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly onPlay?: () => void;
  readonly opens?: boolean;
  readonly label?: string;
  readonly hint?: string;
  readonly testID?: string;
  readonly accessibilityActions?: Pick<
    PressableProps,
    'accessibilityActions' | 'onAccessibilityAction'
  >;
}) {
  const recordedAt = dateLabel ?? formatRecordedAt(at);
  const duration =
    durationMs === null
      ? t('recording.library.durationUnavailable')
      : formatRecordingDuration(durationMs);
  return (
    <>
      {onPlay ? (
        <GlassIconButton
          accessibilityRole="button"
          accessibilityLabel={t('recording.library.playAudio')}
          accessibilityHint={t('recording.library.playAudioHint')}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onPlay}
          style={styles.listPlaybackButton}
          testID={`recording-playback-list-button-${id}`}
          symbolName="play.fill"
        />
      ) : (
        <View
          style={styles.listPlaybackButton}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <AppSymbol name="waveform" size={16} color={appColors.secondary} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          label
            ? label + ', ' + duration
            : [title, recordedAt, duration, review].filter(Boolean).join(', ')
        }
        accessibilityHint={hint}
        accessibilityState={{ disabled }}
        {...accessibilityActions}
        disabled={disabled}
        onPress={onOpen}
        style={styles.summaryAction}
        testID={testID ?? `recording-details-${id}`}
      >
        <View style={styles.summaryText}>
          <Text style={styles.summaryTitle}>{title}</Text>
          <Text style={styles.copy} testID={`recording-row-date-${id}`}>
            {recordedAt}
          </Text>
          <Text style={styles.copy} testID={`recording-row-duration-${id}`}>
            {duration}
          </Text>
          {review ? (
            <View style={reviewBadge}>
              <Text style={reviewText}>{review}</Text>
            </View>
          ) : null}
        </View>
        {opens ? (
          <View testID={`recording-row-chevron-${id}`} accessible={false}>
            <AppSymbol
              name="chevron.right"
              size={16}
              color={appColors.secondary}
            />
          </View>
        ) : null}
      </Pressable>
    </>
  );
}
