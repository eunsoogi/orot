import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { AppButton } from '../layout/AppButton';
import { PageTitleText } from '../layout/PageTitleText';
import { appColors } from '../layout/appColors';
import { appFontSizes } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';

/** The row of a sheet whose Close is not a floating button, or only its title. */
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
    <PageTitleText
      restTop={appSpacing.xs}
      style={[styles.title, !stacked && styles.titleInline]}
    >
      {title}
    </PageTitleText>
  ) : null;
  const cancel = (
    <AppButton
      disabled={cancelDisabled}
      onPress={onCancel}
      size="compact"
      testID={cancelTestID}
      title={glassBack ? navigationText.back.label : t('diet.cancel')}
      variant="cancel"
    />
  );
  return (
    <View style={styles.header}>
      {stacked && heading}
      <View style={styles.actions}>
        {!glassClose && cancel}
        {!stacked && heading}
        {trailingAction ??
          (heading && !stacked && !rail && <View style={styles.spacer} />)}
      </View>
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
