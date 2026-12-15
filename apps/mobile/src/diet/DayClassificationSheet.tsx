import { useState, type ComponentRef } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { SelectedModelControl } from '../layout/SelectedModelControl';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { DayImportRetry } from './DayImportRetry';
import { DayPhotoChoices } from './DayPhotoChoices';
import type { useDayClassification } from './useDayClassification';

type Props = {
  readonly day: string;
  readonly flow: ReturnType<typeof useDayClassification>;
  readonly initialExpanded: boolean;
  readonly openModelSettings: () => void;
  readonly openManual: () => void;
};

/**
 * Conditional sheet shown only when first-time photo-classification consent
 * is required, when food candidates are ready for review, or when original downloads fail.
 */
export function DayClassificationSheet({
  day,
  flow,
  initialExpanded,
  openModelSettings,
  openManual,
}: Props) {
  const { scan, phase, message, checked, results, target, total } = flow;
  const [expanded, setExpanded] = useState(initialExpanded);
  const focusKey =
    phase === 'consent'
      ? 'consent'
      : flow.imports.failed.length
        ? 'retry'
        : 'results';
  const focus = useAccessibilityFocus<ComponentRef<typeof View>>(focusKey);
  const photos = scan?.fresh ?? [];
  const entries = photos.filter(p => results?.has(p.assetLocalId));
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
            {day} ·{' '}
            {phase === 'consent' ? t('diet.day.title') : t('diet.day.results')}
          </Text>
        </View>
        {target ? (
          <SelectedModelControl
            local={onDevice}
            name={t('diet.day.model', {
              recipient: target.recipient,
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
        ) : (
          <>
            {message ? <Text accessibilityRole="alert">{message}</Text> : null}
            {scan?.access === 'limited' ? (
              <>
                <Text>
                  {t('diet.day.limited', { count: scan.ids?.length ?? 0 })}
                </Text>
                <AppButton
                  variant="secondary"
                  title={t('diet.day.extend')}
                  onPress={() => flow.run(false, true)}
                />
                <AppButton
                  variant="secondary"
                  title={t('diet.openSettings')}
                  onPress={() => Linking.openSettings()}
                />
              </>
            ) : null}
            {scan?.more ? <Text>{t('diet.day.limit')}</Text> : null}
            {scan?.failed ? <Text>{t('diet.day.missing')}</Text> : null}
            {results ? (
              <>
                <Text accessibilityLiveRegion="polite">
                  {t('diet.day.summary', {
                    count: results.size,
                    selected: checked.size,
                    other: [...results.values()].filter(v => v === 'other')
                      .length,
                  })}
                </Text>
                <AppButton
                  variant="secondary"
                  title={
                    expanded ? t('diet.day.candidates') : t('diet.day.all')
                  }
                  onPress={() => setExpanded(!expanded)}
                />
              </>
            ) : null}
            <DayPhotoChoices
              entries={entries}
              expanded={expanded}
              flow={flow}
            />
            {results && entries.length ? (
              <AppButton
                title={
                  checked.size
                    ? t('diet.day.review', { count: checked.size })
                    : t('diet.day.excludeAll')
                }
                onPress={flow.review}
              />
            ) : null}
            {scan?.skipped ? (
              <AppButton
                variant="secondary"
                title={t('diet.day.rescan')}
                onPress={() => flow.run(true)}
              />
            ) : null}
            <AppButton
              variant="secondary"
              title={t('diet.day.manual')}
              onPress={openManual}
            />
          </>
        )}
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
