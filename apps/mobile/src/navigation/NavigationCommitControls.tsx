import { StyleSheet, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { providerCatalogContentInset } from '../layout/providerSettingsPresentation';

type Control = Readonly<{
  label: string;
  testID: string;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void | Promise<unknown>;
}>;

/** A decision stays reachable when the shared native host cannot expose its checkmark. */
export function NavigationCommitControls({
  reason,
  save,
  cancel,
  disabled,
  railSide,
  railWidth,
}: {
  reason?: string | null;
  save?: Control;
  cancel?: Control;
  disabled?: boolean;
  railSide?: 'left' | 'right';
  railWidth?: number;
}) {
  if (!reason && !save && !cancel) return null;
  const sideInset =
    railSide === 'left'
      ? { marginLeft: railWidth }
      : { marginRight: railWidth };
  return (
    <View
      style={[styles.footer, sideInset]}
      testID={save ? 'feature-model-commit' : undefined}
    >
      {reason ? (
        <AppText accessibilityRole="status" style={styles.message}>
          {reason}
        </AppText>
      ) : null}
      {save || cancel ? (
        <View style={styles.controls}>
          {cancel ? (
            <AppButton
              style={styles.button}
              title={cancel.label}
              testID={cancel.testID}
              variant="neutral"
              disabled={disabled || cancel.disabled}
              onPress={cancel.onPress}
            />
          ) : null}
          {save ? (
            <AppButton
              style={styles.button}
              title={save.label}
              testID={save.testID}
              disabled={disabled || save.disabled}
              busy={save.busy}
              onPress={save.onPress}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: {
    backgroundColor: appColors.surface,
    paddingHorizontal: providerCatalogContentInset,
    paddingVertical: appSpacing.sm,
    gap: appSpacing.sm,
  },
  message: { color: appColors.secondary },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  button: { flexGrow: 1, minWidth: 112 },
});
