import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import {
  overseasTransferNotice,
  privacyPolicyNotice,
} from '../../privacy/privacyNotices';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';
import { PrivacyNoticeModal } from '../../privacy/PrivacyNoticeModal';

interface UnifiedConsentNoticeRowsProps {
  readonly policyChecked: boolean;
  readonly overseasChecked: boolean;
  readonly disabled?: boolean;
  readonly onTogglePolicy: () => void;
  readonly onToggleOverseas: () => void;
}

/**
 * Individually selectable privacy-policy acknowledgment and optional overseas transfer rows.
 * Full-text actions stay separate from the checkboxes so opening or closing a notice never selects it.
 */
export function UnifiedConsentNoticeRows({
  policyChecked,
  overseasChecked,
  disabled = false,
  onTogglePolicy,
  onToggleOverseas,
}: UnifiedConsentNoticeRowsProps) {
  const [openDocument, setOpenDocument] = useState<
    'privacy' | 'overseas' | null
  >(null);
  const activeDocument =
    openDocument === 'privacy'
      ? privacyPolicyNotice
      : openDocument === 'overseas'
        ? overseasTransferNotice
        : null;

  return (
    <View style={styles.list} testID="unified-consent-notice-rows">
      <NoticeChoiceRow
        checked={policyChecked}
        checkboxTestID="unified-consent-privacy-policy-checkbox"
        detailLabel={t('unifiedConsent.privacyPolicyViewFullLabel')}
        detailTestID="unified-consent-privacy-policy-detail"
        detailTitle={t('unifiedConsent.privacyPolicyViewFull')}
        disabled={disabled}
        onOpenDetail={() => setOpenDocument('privacy')}
        onToggle={onTogglePolicy}
        subtitle={t('unifiedConsent.privacyPolicySubtitle')}
        title={t('unifiedConsent.privacyPolicyTitle')}
      />
      <NoticeChoiceRow
        checked={overseasChecked}
        checkboxTestID="unified-consent-overseas-transfer-checkbox"
        detailLabel={t('unifiedConsent.overseasTransferViewFullLabel')}
        detailTestID="unified-consent-overseas-transfer-detail"
        detailTitle={t('unifiedConsent.overseasTransferViewFull')}
        disabled={disabled}
        onOpenDetail={() => setOpenDocument('overseas')}
        onToggle={onToggleOverseas}
        subtitle={t('unifiedConsent.overseasTransferSubtitle')}
        title={t('unifiedConsent.overseasTransferTitle')}
      />
      <PrivacyNoticeModal
        document={activeDocument}
        onClose={() => setOpenDocument(null)}
      />
    </View>
  );
}

/** One selectable notice. Its full text opens from a separate button. */
export function NoticeChoiceRow({
  title,
  subtitle,
  checked,
  disabled = false,
  checkboxTestID,
  detailTitle,
  detailLabel,
  detailTestID,
  onToggle,
  onOpenDetail,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly checkboxTestID: string;
  readonly detailTitle: string;
  readonly detailLabel: string;
  readonly detailTestID: string;
  readonly onToggle: () => void;
  readonly onOpenDetail: () => void;
}) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityLabel={`${title}, ${subtitle}`}
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.checkboxRow,
          pressed && styles.pressed,
          disabled && styles.disabled,
        ]}
        testID={checkboxTestID}
      >
        <AppSymbol
          color={checked ? appColors.primaryText : appColors.secondary}
          name={checked ? 'checkmark.square.fill' : 'square'}
          size={22}
        />
        <View style={styles.copy}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityLabel={detailLabel}
        accessibilityRole="button"
        onPress={onOpenDetail}
        style={({ pressed }) => [
          styles.detailButton,
          pressed && styles.pressed,
        ]}
        testID={detailTestID}
      >
        <Text style={styles.detailText}>{detailTitle}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: appSpacing.sm,
  },
  row: {
    backgroundColor: appColors.background,
    borderRadius: appRadii.md,
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  checkboxRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.sm,
    minHeight: 44,
    paddingVertical: appSpacing.xs,
  },
  copy: {
    flex: 1,
    gap: appSpacing.xs,
    minWidth: 0,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  subtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  detailButton: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: 44,
    paddingVertical: appSpacing.xs,
  },
  detailText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.65,
  },
  disabled: {
    opacity: 0.45,
  },
});
