import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { AppText as Text } from '../../layout/AppText';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';
import { InferenceConsentSettings } from './InferenceConsentSettings';
import { UnifiedConsentNoticeRows } from './UnifiedConsentManagementRows';

interface UnifiedConsentManagementSectionProps {
  readonly onClearingChange?: (clearing: boolean) => void;
}

/**
 * Single settings surface for privacy-policy acknowledgment, optional overseas
 * transfer choice, full-text inspection, and clearing stored external transfer consent.
 * Reading or acknowledging notices here never grants outbound inference or search consent.
 */
export function UnifiedConsentManagementSection({
  onClearingChange,
}: UnifiedConsentManagementSectionProps) {
  const [policyChecked, setPolicyChecked] = useState(false);
  const [overseasChecked, setOverseasChecked] = useState(false);
  const [clearing, setClearing] = useState(false);

  const handleClearingChange = useCallback(
    (next: boolean) => {
      setClearing(next);
      onClearingChange?.(next);
    },
    [onClearingChange],
  );

  const handleCleared = useCallback(() => {
    setPolicyChecked(false);
    setOverseasChecked(false);
  }, []);

  return (
    <View style={styles.container} testID="unified-consent-management">
      <Text style={styles.description}>
        {t('unifiedConsent.sectionDescription')}
      </Text>
      <UnifiedConsentNoticeRows
        disabled={clearing}
        onToggleOverseas={() => setOverseasChecked(current => !current)}
        onTogglePolicy={() => setPolicyChecked(current => !current)}
        overseasChecked={overseasChecked}
        policyChecked={policyChecked}
      />
      <InferenceConsentSettings
        onCleared={handleCleared}
        onClearingChange={handleClearingChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: appSpacing.md,
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
