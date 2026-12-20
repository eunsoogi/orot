import { apiKeyRecipientDisplayName } from '../providers/apiKey/apiKeyProviderRegistry';
import { type ComponentRef } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { SelectedModelControl } from '../layout/SelectedModelControl';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { DayImportRetry } from './DayImportRetry';
import type { useDayClassification } from './useDayClassification';

type Props = {
  readonly day: string;
  readonly flow: ReturnType<typeof useDayClassification>;
  readonly openModelSettings: () => void;
};

/**
 * Conditional sheet shown only when first-time photo-classification consent
 * is required or when original downloads need a retry.
 */
export function DayClassificationSheet({
  day,
  flow,
  openModelSettings,
}: Props) {
  const { phase, target, total } = flow;
  const focusKey =
    phase === 'consent'
      ? 'consent'
      : flow.imports.failed.length
        ? 'retry'
        : 'saving';
  const focus = useAccessibilityFocus<ComponentRef<typeof View>>(focusKey);
  const saving = phase === 'saving';
  const onDevice = target?.destination === 'on-device';
  const close = () => {
    if (phase === 'consent') flow.declineConsent();
    else flow.closeSheet();
  };

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={close}>
      <ScrollView style={styles.page} contentContainerStyle={styles.list}>
        <View accessible ref={focus} accessibilityRole="header">
          <Text>
            {day}{' '}
            {phase === 'consent'
              ? t('diet.day.title')
              : t('diet.day.downloadFailed')}
          </Text>
        </View>
        {target ? (
          <SelectedModelControl
            local={onDevice}
            name={t('diet.day.model', {
              recipient: apiKeyRecipientDisplayName(target.recipient),
              model: target.modelName,
            })}
            onPress={
              saving || flow.imports.failed.length
                ? undefined
                : openModelSettings
            }
          />
        ) : null}
        {phase === 'consent' ? (
          <>
            <Text>
              {t(
                onDevice
                  ? 'diet.day.disclosureOnDevice'
                  : 'diet.day.disclosure',
                {
                  count: total,
                },
              )}
            </Text>
            <AppButton
              testID="diet-day-consent-accept"
              title={t(onDevice ? 'diet.day.grantOnDevice' : 'diet.day.grant')}
              onPress={flow.acceptConsent}
            />
          </>
        ) : saving ? (
          <Text>{t('diet.day.saving')}</Text>
        ) : flow.imports.failed.length ? (
          <DayImportRetry imports={flow.imports} />
        ) : null}
        <AppButton
          variant="cancel"
          disabled={saving}
          title={t('diet.cancel')}
          onPress={close}
        />
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: appColors.background },
  list: { padding: appSpacing.xxl, gap: appSpacing.lg },
});
