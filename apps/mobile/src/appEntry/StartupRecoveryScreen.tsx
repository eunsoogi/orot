import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import SafeAreaLayout from '../layout/SafeAreaLayout';

export function StartupRecoveryScreen({ onRetry }: { onRetry: () => void }) {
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
            {t('assistantAppearance.loadError')}
          </AppText>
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
  action: { alignSelf: 'center', maxWidth: '100%', paddingHorizontal: 20 },
});
