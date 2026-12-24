import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/** Use the full scaled warning inside the shared accessory lane. */
function ComposerPreflightNotice({ message }: { readonly message: string }) {
  return (
    <View style={styles.notice} testID="rag-conversation-composer-warning">
      <View pointerEvents="none" style={styles.icon}>
        <AppSymbol name="exclamationmark.circle" color={appColors.danger} />
      </View>
      <AppText
        accessibilityRole="alert"
        style={styles.message}
        testID="rag-conversation-error"
      >
        {message}
      </AppText>
    </View>
  );
}

export function ComposerPreflightAccessory({
  message,
  children,
}: {
  readonly message: string;
  readonly children: ReactNode;
}) {
  return (
    <>
      {message ? <ComposerPreflightNotice message={message} /> : null}
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.sm,
    paddingHorizontal: appSpacing.lg,
    paddingTop: appSpacing.lg,
    paddingBottom: appSpacing.xs,
  },
  icon: { marginTop: appSpacing.micro, flexShrink: 0 },
  message: { ...appTypography.footnoteStrong, flex: 1, minWidth: 0 },
});
