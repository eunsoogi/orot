import { Pressable } from 'react-native';
import { t } from '../i18n';
import {
  RecordsEntryActionContent,
  recordsEntryActionStyles as styles,
} from '../layout/RecordsEntryActionContent';

/** Keeps manually entered history distinct while exposing it beside imported records. */
export function ManualHistoryAction({
  onPress,
  showDivider = false,
}: {
  readonly onPress: () => void;
  readonly showDivider?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.row, showDivider && styles.divider]}
      testID="records-open-manual-history"
    >
      <RecordsEntryActionContent
        symbol="text.book.closed"
        title={t('manualHistory.title')}
        summary={t('manualHistory.subtitle')}
      />
    </Pressable>
  );
}
