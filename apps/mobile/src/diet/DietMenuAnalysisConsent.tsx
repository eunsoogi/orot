import { apiKeyRecipientDisplayName } from '../providers/apiKey/apiKeyProviderRegistry';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import {
  ApiKeyVendorNotices,
  apiKeySelectionNotices,
} from '../providers/apiKey/ApiKeyVendorNotices';
import { DietNotice } from './DietNotice';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';

/**
 * The consent step (DESIGN_SPEC 4.1, SPEC 6.1): who receives the photos, the chosen model,
 * what is sent and what is not, the caution about what photos show, and that agreeing turns
 * automatic analysis on. The local consent page stays still when everything fits;
 * its complete disclosure and actions can move together in a constrained window.
 */
export function DietMenuAnalysisConsent({
  input,
  agreeing,
  failed,
  onAgree,
  onSkip,
}: {
  readonly input: SupportedPhotoInput;
  readonly agreeing: boolean;
  readonly failed: boolean;
  readonly onAgree: () => void;
  readonly onSkip: () => void;
}) {
  // On-device analysis keeps photos on this iPhone, so it must not read as a transfer.
  const onDevice = input.destination === 'on-device';
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const needsOverflowScroll =
    viewportHeight > 0 && contentHeight > viewportHeight + 1;

  const disclosure = (
    <View style={[styles.body, onDevice && styles.localBody]}>
      <View style={styles.heading}>
        <AppSymbol
          name={onDevice ? 'iphone' : 'paperplane'}
          size={28}
          color={appColors.primaryText}
        />
        <Text accessibilityRole="header" style={styles.title}>
          {t(onDevice ? 'diet.consent.titleOnDevice' : 'diet.consent.title')}
        </Text>
      </View>
      <View style={styles.card}>
        <Field
          label={t(
            onDevice
              ? 'diet.consent.recipientOnDevice'
              : 'diet.consent.recipient',
          )}
          value={apiKeyRecipientDisplayName(input.recipient)}
          testID="diet-analysis-consent-recipient"
        />
        <View style={styles.divider} />
        <Field
          label={t('diet.consent.model')}
          value={input.modelName}
          testID="diet-analysis-consent-model"
        />
      </View>
      <ApiKeyVendorNotices
        notices={apiKeySelectionNotices(input.providerId)}
        testID="diet-analysis-consent-vendor-notice"
      />
      <View style={styles.card}>
        <Field
          label={t(
            onDevice ? 'diet.consent.sentOnDevice' : 'diet.consent.sent',
          )}
          value={
            // The added line speaks of a transfer and a fee, which on-device analysis has not.
            onDevice
              ? t('diet.consent.sentValue')
              : `${t('diet.consent.sentValue')}\n${t('diet.consent.sentSplit')}`
          }
        />
        <Field
          label={t(
            onDevice ? 'diet.consent.notSentOnDevice' : 'diet.consent.notSent',
          )}
          value={t('diet.consent.notSentValue')}
        />
        <View style={[styles.box, styles.caution]}>
          <Text style={styles.value}>
            {t(
              onDevice
                ? 'diet.consent.cautionOnDevice'
                : 'diet.consent.caution',
            )}
          </Text>
        </View>
        <View style={[styles.box, styles.future]}>
          <Text style={styles.value}>
            {t(
              onDevice ? 'diet.consent.futureOnDevice' : 'diet.consent.future',
            )}
          </Text>
        </View>
      </View>
      {failed ? (
        <DietNotice
          notice={{ message: t('diet.consent.failed') }}
          tone="danger"
        />
      ) : null}
    </View>
  );
  const actions = (
    <View style={[styles.actions, onDevice && styles.localActions]}>
      <AppButton
        busy={agreeing}
        onPress={onAgree}
        testID="diet-analysis-consent-accept"
        title={t('diet.consent.accept')}
      />
      <AppButton
        disabled={agreeing}
        onPress={onSkip}
        testID="diet-analysis-consent-skip"
        title={t('diet.analysis.skip')}
        variant="cancel"
      />
    </View>
  );
  return (
    <View style={styles.content} testID="diet-analysis-consent">
      {onDevice ? (
        <ScrollView
          style={styles.content}
          contentContainerStyle={styles.fill}
          testID="diet-analysis-consent-scroll"
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          showsVerticalScrollIndicator={false}
          alwaysBounceVertical={false}
          bounces={false}
          scrollEnabled={needsOverflowScroll}
          onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
        >
          <View
            style={styles.localPage}
            testID="diet-analysis-consent-page"
            onLayout={event =>
              setContentHeight(event.nativeEvent.layout.height)
            }
          >
            {disclosure}
            {actions}
          </View>
        </ScrollView>
      ) : (
        <>
          <ScrollView testID="diet-analysis-consent-scroll">
            {disclosure}
          </ScrollView>
          {actions}
        </>
      )}
    </View>
  );
}

function Field({
  label,
  value,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly testID?: string;
}) {
  return (
    <View accessible style={styles.field} testID={testID}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, minHeight: 0 },
  body: { gap: appSpacing.lg, paddingBottom: appSpacing.lg },
  localBody: {
    gap: appSpacing.md,
    paddingTop: appSpacing.xs,
    paddingBottom: appSpacing.sm,
  },
  fill: { flexGrow: 1 },
  localPage: { flexGrow: 1, justifyContent: 'space-between' },
  heading: { alignItems: 'center', gap: appSpacing.sm },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
    textAlign: 'center',
  },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    gap: appSpacing.md,
    padding: appSpacing.lg,
  },
  divider: {
    backgroundColor: appColors.border,
    height: StyleSheet.hairlineWidth,
  },
  field: { gap: appSpacing.xs },
  label: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  value: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  box: { borderRadius: appRadii.md, padding: appSpacing.md },
  caution: { backgroundColor: appColors.warningSurface },
  future: { backgroundColor: appColors.primarySoft },
  actions: { gap: appSpacing.sm, paddingVertical: appSpacing.lg },
  localActions: { paddingVertical: appSpacing.md },
});
