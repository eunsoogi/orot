import type { ComponentRef, Ref } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import type { RecentRecordEntry } from './RecordsRecentTimeline';
import { formatRecentTime } from './RecordsRecentTimeline';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

interface RecordsRecentSourceEntryProps {
  readonly record: RecentRecordEntry;
  /** The deletion of this record did not finish. */
  readonly failure?: string;
  readonly groupLabel: string;
  readonly documentIndex?: number;
  readonly documentsOpening: boolean;
  readonly disabled?: boolean;
  readonly onOpen: () => void;
  readonly rowRef?: Ref<ComponentRef<typeof Pressable>>;
  readonly onLayout?: () => void;
}

/** Renders a real local source and routes each record type to its existing destination. */
export function RecordsRecentSourceEntry({
  record,
  failure,
  groupLabel,
  documentIndex,
  documentsOpening,
  disabled = false,
  onOpen,
  rowRef,
  onLayout,
}: RecordsRecentSourceEntryProps) {
  const time = formatRecentTime(record.timestamp);
  const testID =
    record.kind === 'medical_document'
      ? `medical-document-source-${documentIndex}`
      : `records-recent-source-${record.id}`;
  const icon =
    record.kind === 'recording'
      ? 'mic.fill'
      : record.kind === 'saved_memory'
        ? 'bookmark'
        : 'doc.text';
  const label = [groupLabel, record.title, record.summary, failure, time]
    .filter(Boolean)
    .join(', ');

  return (
    <Pressable
      ref={rowRef}
      onLayout={onLayout}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={
        disabled || (record.kind === 'medical_document' && documentsOpening)
      }
      key={`${record.kind}:${record.id}`}
      onPress={onOpen}
      style={[
        styles.row,
        record.kind === 'medical_document' &&
          documentsOpening &&
          styles.disabled,
      ]}
      testID={testID}
    >
      <View style={styles.icon}>
        <AppSymbol name={icon} color={appColors.primaryText} />
      </View>
      <View style={styles.copy}>
        <Text style={styles.title}>{record.title}</Text>
        {record.summary ? (
          <Text style={styles.summary}>{record.summary}</Text>
        ) : null}
        {failure ? (
          <Text style={[styles.summary, styles.failure]}>{failure}</Text>
        ) : null}
      </View>
      <Text style={styles.time}>{time}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.compact,
    minHeight: 44,
    minWidth: 0,
    paddingVertical: appSpacing.sm,
  },
  icon: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
  },
  copy: { flex: 1, gap: appSpacing.xs, minWidth: 0 },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  summary: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  failure: { color: appColors.danger },
  time: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    textAlign: 'right',
  },
  disabled: { opacity: 0.55 },
});
