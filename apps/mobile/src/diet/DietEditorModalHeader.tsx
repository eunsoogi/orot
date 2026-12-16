import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import { appColors } from '../layout/appColors';
import { appFontSizes } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';

export function DietEditorModalHeader({
  title,
  stacked,
  glassClose,
  glassBack,
  rail,
  trailingAction,
  onCancel,
  cancelDisabled,
  cancelTestID,
}: {
  readonly title?: string;
  readonly stacked: boolean;
  readonly glassClose: boolean;
  readonly glassBack: boolean;
  readonly rail: boolean;
  readonly trailingAction?: ReactNode;
  readonly onCancel: () => void;
  readonly cancelDisabled?: boolean;
  readonly cancelTestID: string;
}) {
  const heading = title ? (
    <AppText
      accessibilityRole="header"
      style={[styles.title, !stacked && styles.titleInline]}
    >
      {title}
    </AppText>
  ) : null;
  const cancel = (
    <AppButton
      disabled={cancelDisabled}
      onPress={onCancel}
      size="compact"
      testID={cancelTestID}
      title={t('diet.cancel')}
      variant="cancel"
    />
  );
  return (
    <View style={styles.header}>
      {glassClose && !rail ? (
        <FloatingModalActionHeader
          label={
            (glassBack ? navigationText.back : navigationText.close)
              .accessibilityLabel
          }
          symbol={glassBack ? 'chevron.backward' : 'xmark'}
          onPress={onCancel}
          disabled={cancelDisabled}
          gutter={0}
          testID={cancelTestID}
        >
          {heading}
          {trailingAction}
        </FloatingModalActionHeader>
      ) : (
        <>
          {stacked && heading}
          <View style={styles.actions}>
            {!glassClose && cancel}
            {!stacked && heading}
            {trailingAction ??
              (heading && !stacked && !rail && <View style={styles.spacer} />)}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.xs,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: appSpacing.xs,
  },
  title: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
    textAlign: 'center',
  },
  titleInline: { flex: 1 },
  spacer: { width: 60 },
});
