import { Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { providerSettingsStyles as styles } from '../layout/providerSettingsPresentation';

/** Sibling icon actions preserve the existing account callbacks; neither reads a credential. */
export function APIAccountActions({
  disabled,
  busy,
  editing,
  onEdit,
  onRemove,
  testIDPrefix,
  editLabel,
  removeLabel,
}: {
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly editing: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  /** Every API-key account names its own provider in the labels and test ids. */
  readonly testIDPrefix: string;
  readonly editLabel: string;
  readonly removeLabel: string;
}) {
  return (
    <View style={actionStyles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={editLabel}
        accessibilityState={{ disabled: disabled || editing, busy }}
        disabled={disabled || editing}
        style={styles.action}
        onPress={onEdit}
        testID={`${testIDPrefix}-edit`}
      >
        <AppSymbol name="pencil" size={18} color={appColors.primary} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={removeLabel}
        accessibilityState={{ disabled, busy }}
        disabled={disabled}
        style={styles.action}
        onPress={onRemove}
        testID={`${testIDPrefix}-remove`}
      >
        <AppSymbol
          name="rectangle.portrait.and.arrow.right"
          size={18}
          color={appColors.primary}
        />
      </Pressable>
    </View>
  );
}

const actionStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
