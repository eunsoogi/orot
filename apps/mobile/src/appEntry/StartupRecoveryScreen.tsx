import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import SafeAreaLayout from '../layout/SafeAreaLayout';

/** Centered, non-scrolling recovery notice shared by startup failures. Each
 * caller names its own failure: a real assistant settings load failure and an
 * unavailable startup inbox lane must not read the same, or a lane failure
 * would claim that stored settings could not be loaded. */
export function StartupRecoveryScreen({
  message,
  code,
  onRetry,
}: {
  message: string;
  /** Fixed, non-personal failure labels a person can read back or copy so a
   * failure repeated on a device names its step without collecting logs. */
  code?: string;
  onRetry: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const short = height < 420;
  return (
    <SafeAreaLayout scrollable={false}>
      <View
        testID="startup-recovery-surface"
        style={[
          styles.surface,
          short ? styles.short : width >= 600 && styles.expanded,
        ]}
      >
        <View
          testID="startup-recovery-group"
          style={[styles.group, short && styles.shortGroup]}
        >
          <AppText
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={styles.message}
          >
            {message}
          </AppText>
          {code ? (
            <AppText
              testID="startup-recovery-code"
              selectable
              style={styles.code}
            >
              {t('assistantAppearance.errorCode', { code })}
            </AppText>
          ) : null}
          <AppButton
            title={t('assistantAppearance.retry')}
            size="compact"
            style={styles.action}
            onPress={onRetry}
          />
        </View>
      </View>
    </SafeAreaLayout>
  );
}

const styles = StyleSheet.create({
  surface: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  expanded: { paddingHorizontal: 40 },
  short: { paddingVertical: 16 },
  group: { width: '100%', maxWidth: 440, alignItems: 'center', gap: 24 },
  shortGroup: { gap: 16 },
  message: { textAlign: 'center', fontSize: 20, fontWeight: '600' },
  code: { textAlign: 'center', fontSize: 13, color: appColors.secondary },
  action: { alignSelf: 'center', maxWidth: '100%', paddingHorizontal: 20 },
});
