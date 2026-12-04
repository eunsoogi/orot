import { t } from '../i18n';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { materialLibraryStyles } from '../layout/MaterialLibraryRows';
import { appColors } from '../layout/appColors';
import { recordingExportOptionStyles as styles } from './RecordingExportOption.styles';

interface RecordingExportOptionProps {
  readonly kind: 'audio' | 'transcript';
  readonly title: string;
  readonly description: string;
  readonly hint: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly testID: string;
  readonly listRow?: boolean;
  readonly divider?: boolean;
}

/** A large two-line share action keeps audio and the latest transcript distinct. */
export default function RecordingExportOption({
  kind,
  title,
  description,
  hint,
  disabled,
  onPress,
  testID,
  listRow = false,
  divider = false,
}: RecordingExportOptionProps) {
  const transcript = kind === 'transcript';
  // The fixed side icons leave too little room for scaled copy in an inline card.
  const { fontScale } = useWindowDimensions();
  const stacked = !listRow && fontScale > 1.3;
  const regularLayout = listRow ? styles.listRow : styles.card;
  const icon = (
    <View
      style={[
        styles.iconTile,
        (listRow || stacked) && styles.compactIconTile,
        transcript ? styles.transcriptTile : styles.audioTile,
      ]}
    >
      <AppSymbol
        name={transcript ? 'doc.text' : 'waveform'}
        color={transcript ? appColors.green : appColors.primaryText}
      />
    </View>
  );
  const trailing = (
    <View style={styles.trailing}>
      <AppSymbol name="square.and.arrow.up" color={appColors.primary} />
      <AppSymbol name="chevron.right" size={15} color={appColors.secondary} />
    </View>
  );
  const action = (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={title}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.option,
        stacked ? styles.stackedAction : regularLayout,
        divider && materialLibraryStyles.divider,
        disabled && !stacked && styles.disabled,
      ]}
      testID={testID}
    >
      {stacked ? (
        <View style={styles.stackedHeader}>
          {icon}
          {trailing}
        </View>
      ) : (
        icon
      )}
      <View style={stacked ? styles.stackedCopy : styles.copy}>
        <AppText style={styles.title}>{title}</AppText>
        {!stacked && (
          <AppText style={styles.description}>{description}</AppText>
        )}
      </View>
      {!stacked && trailing}
    </Pressable>
  );
  if (!stacked) return action;

  // The full-size explanation remains readable without enlarging the button's hit frame.
  return (
    <View
      style={[styles.card, styles.stackedCard, disabled && styles.disabled]}
    >
      {action}
      <AppText style={[styles.description, styles.stackedDescription]}>
        {description}
      </AppText>
    </View>
  );
}

export function InlineRecordingExportOptions({
  disabled,
  transcriptDisabled,
  onAudio,
  onTranscript,
}: {
  disabled: boolean;
  transcriptDisabled: boolean;
  onAudio: () => void | Promise<void>;
  onTranscript: () => void | Promise<void>;
}) {
  return (
    <>
      <RecordingExportOption
        kind="audio"
        title={t('recording.export.audio')}
        description={t('recording.export.audioDescription')}
        hint={t('recording.export.audioHint')}
        disabled={disabled}
        onPress={() => {
          onAudio();
        }}
        testID="recording-export-audio"
      />
      {/* Re-read on press so a transcript created after this panel mounts stays exportable. */}
      <RecordingExportOption
        kind="transcript"
        title={t('recording.export.transcript')}
        description={t('recording.export.transcriptDescription')}
        hint={t('recording.export.transcriptHint')}
        disabled={disabled || transcriptDisabled}
        onPress={() => {
          onTranscript();
        }}
        testID="recording-export-transcript"
      />
    </>
  );
}
