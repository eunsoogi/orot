import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import type { PossibilityInlineError } from './overviewInlineErrorOwnership';

/**
 * Renders a Disease Possibility generation or save failure inline beneath the
 * visible report so it never covers report text and remains dismissible.
 */
export function OverviewPossibilityInlineError({
  error,
  hasVisibleReport,
}: {
  readonly error: PossibilityInlineError;
  readonly hasVisibleReport: boolean;
}) {
  return (
    <View style={styles.container} testID="overview-possibility-inline-error">
      <View style={styles.textColumn}>
        {hasVisibleReport && error.kind === 'generation' ? (
          <AppText style={styles.context}>
            {t('ragConversation.possibilityNewRequestFailedNotice')}
          </AppText>
        ) : null}
        <AppText
          accessibilityRole="alert"
          style={styles.message}
          testID="rag-conversation-error"
        >
          {error.text}
        </AppText>
      </View>
      <Pressable
        accessibilityHint={t('ragConversation.dismissFloatingReply')}
        accessibilityLabel={t('ragConversation.dismissError')}
        accessibilityRole="button"
        hitSlop={8}
        onPress={error.dismiss}
        style={styles.dismissButton}
        testID="overview-possibility-error-dismiss"
      >
        <AppText style={styles.dismissLabel}>
          {t('ragConversation.closeNotice')}
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.cozy,
    paddingVertical: appSpacing.md,
    borderRadius: appRadii.md,
    borderWidth: 1,
    borderColor: appColors.danger,
    backgroundColor: appColors.dangerSurface,
  },
  textColumn: {
    flex: 1,
    gap: appSpacing.xs,
  },
  context: {
    ...appTypography.footnote,
    color: appColors.secondary,
  },
  message: {
    ...appTypography.subhead,
    color: appColors.danger,
  },
  dismissButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.sm,
  },
  dismissLabel: {
    ...appTypography.subheadStrong,
    color: appColors.primaryText,
  },
});
