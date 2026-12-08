import { Pressable, StyleSheet } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appFontSizes } from '../layout/appTypography';

export function SettingsMemoryAction({
  action,
  settingsKey,
  testId,
  onPress,
}: {
  readonly action: 'disable' | 'retry';
  readonly settingsKey:
    | 'settings.automaticMemory'
    | 'settings.routineMemory'
    | 'settings.authoredNoteMemory';
  readonly testId: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={styles.action}
      testID={`${testId}-${action}`}
    >
      <AppText style={styles.actionText}>
        {t(`${settingsKey}.${action}`)}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  action: { justifyContent: 'center', minHeight: 44 },
  actionText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
});
