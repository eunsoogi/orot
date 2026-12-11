import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { MANUAL_HISTORY_KINDS, type ManualHistoryScreenRecord } from './types';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

/** Wraps measured choices and exposes selection independently from color. */
export function ManualHistoryKindControls({
  kind,
  onChange,
  disabled,
  inline,
}: {
  readonly kind: ManualHistoryScreenRecord['kind'];
  readonly onChange: (value: ManualHistoryScreenRecord['kind']) => void;
  readonly disabled: boolean;
  readonly inline: boolean;
}) {
  return (
    <View style={[styles.choices, inline && styles.inline]}>
      {MANUAL_HISTORY_KINDS.map(value => (
        <Pressable
          key={value}
          accessibilityRole="radio"
          accessibilityState={{ selected: kind === value, disabled }}
          disabled={disabled}
          onPress={() => onChange(value)}
          style={[styles.choice, kind === value && styles.selected]}
          testID={'manual-history-kind-' + value}
        >
          <Text style={kind === value ? styles.selectedText : styles.text}>
            {(kind === value ? '✓ ' : '') +
              t(
                ('manualHistory.kind.' +
                  value) as `manualHistory.kind.${ManualHistoryScreenRecord['kind']}`,
              )}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
const styles = StyleSheet.create({
  choices: { gap: appSpacing.sm },
  inline: { flexDirection: 'row', flexWrap: 'wrap' },
  choice: {
    minHeight: 48,
    padding: appSpacing.md,
    borderRadius: appRadii.md,
    borderWidth: 1,
    borderColor: appColors.border,
    justifyContent: 'center',
  },
  selected: {
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
  },
  text: { color: appColors.text, fontSize: appFontSizes.body },
  selectedText: {
    color: appColors.primaryText,
    fontWeight: '600',
    fontSize: appFontSizes.body,
  },
});
