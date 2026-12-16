import { View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { PageHeading } from '../layout/PageHeading';
import { AppText as Text } from '../layout/AppText';
import {
  materialLibraryStyles,
  useMaterialLibraryTitleInset,
} from '../layout/MaterialLibraryRows';
import { t } from '../i18n';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';

/** Recording library copy and heading geometry are the same in browse and select mode. */
export function RecordingLibraryHeading({
  destination,
  action,
  description,
  disabled,
}: {
  readonly destination: boolean;
  readonly action?: () => void;
  readonly description?: string;
  readonly disabled?: boolean;
}) {
  const titleInset = useMaterialLibraryTitleInset();
  return (
    <>
      <View
        style={[styles.libraryHeading, destination ? titleInset : undefined]}
      >
        {destination ? (
          // The saved-recordings route shares the Settings page title.
          <PageHeading style={styles.pageTitle} testID="saved-recordings-title">
            {t('recording.library.title')}
          </PageHeading>
        ) : (
          <Text accessibilityRole="header" style={styles.title}>
            {t('recording.library.title')}
          </Text>
        )}
        {action ? (
          <GlassIconButton
            accessibilityRole="button"
            accessibilityLabel={t('recording.start')}
            disabled={disabled}
            onPress={action}
            style={styles.listPlaybackButton}
            testID="saved-recordings-new"
            symbolName="mic.fill"
          />
        ) : null}
      </View>
      {destination ? (
        <Text style={materialLibraryStyles.description}>
          {description ?? t('recording.library.description')}
        </Text>
      ) : null}
    </>
  );
}
