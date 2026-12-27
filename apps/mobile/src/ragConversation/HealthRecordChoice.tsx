import { Pressable, StyleSheet, View } from 'react-native';
import { appColors } from '../layout/appColors';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import {
  AccentCheckboxIndicator,
  type CheckboxValue,
} from '../layout/CheckboxIndicator';
import { materialLibraryFacePadding } from '../layout/MaterialLibrarySwipeRow';
import type { HealthRecordChoiceRow } from './healthRecordChoiceRows';

/** The whole row is one checkbox; its label carries everything it shows. */
export function HealthRecordChoice({
  row,
  checked,
  disabled,
  onToggle,
}: {
  readonly row: HealthRecordChoiceRow;
  readonly checked: CheckboxValue;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const { title, value, time, source } = row;
  return (
    <Pressable
      accessibilityLabel={[title, value, time, source].join(', ')}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={styles.row}
      testID={'health-record-choice-' + row.key}
    >
      <AccentCheckboxIndicator checked={checked} compact />
      <View style={styles.copy}>
        <AppText style={styles.title}>{title}</AppText>
        <AppText style={styles.value}>{value}</AppText>
        <AppText style={styles.detail}>{time}</AppText>
        <AppText style={styles.detail}>{source}</AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    minHeight: 44,
    paddingVertical: materialLibraryFacePadding,
  },
  copy: { flex: 1, gap: appSpacing.micro, minWidth: 0 },
  title: { ...appTypography.footnote, color: appColors.secondary },
  value: { ...appTypography.body, color: appColors.text, fontWeight: '600' },
  detail: { ...appTypography.footnote, color: appColors.secondary },
});
