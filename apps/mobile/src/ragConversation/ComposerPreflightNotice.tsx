import { StyleSheet, View, type ViewProps } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/** Shares the editor's material and measures its own row, not the transcript. */
export function ComposerPreflightNotice({
  message,
  onLayout,
}: {
  readonly message: string;
  readonly onLayout: ViewProps['onLayout'];
}) {
  return (
    <View
      onLayout={onLayout}
      style={styles.notice}
      testID="rag-conversation-composer-warning"
    >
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
