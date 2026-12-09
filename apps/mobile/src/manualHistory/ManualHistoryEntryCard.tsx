import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import type { ManualHistoryScreenRecord } from './types';
import {
  manualHistoryReviewLabel,
  manualHistoryEffectiveDateLabel,
} from './manualHistoryLabels';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

function kindLabel(kind: ManualHistoryScreenRecord['kind']): string {
  return t(
    ('manualHistory.kind.' +
      kind) as `manualHistory.kind.${ManualHistoryScreenRecord['kind']}`,
  );
}

/** Shows date and provenance beside each item so unknown dates remain explicit in the list. */
export function ManualHistoryEntryCard({
  entry,
  onOpenDetails,
  expanded,
  disabled,
  children,
}: {
  readonly entry: ManualHistoryScreenRecord;
  readonly expanded: boolean;
  readonly disabled: boolean;
  readonly children?: ReactNode;
  readonly onOpenDetails: () => void;
}) {
  return (
    <View style={styles.card} testID={'manual-history-entry-' + entry.id}>
      {/* Metadata stays outside the grouped button so VoiceOver retains each date, kind and source. */}
      <View style={styles.metadata}>
        <Text style={styles.date} testID={'manual-history-date-' + entry.id}>
          {manualHistoryEffectiveDateLabel(entry.effectiveDate)}
        </Text>
        <Text style={[styles.badge, kindColors[entry.kind]]}>
          {kindLabel(entry.kind)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('manualHistory.details') + ': ' + entry.title}
        accessibilityState={{ expanded, disabled }}
        disabled={disabled}
        onPress={onOpenDetails}
        style={styles.summary}
        testID={'manual-history-details-' + entry.id}
      >
        <Text style={[styles.entryTitle, styles.copy]}>{entry.title}</Text>
        <AppSymbol
          name={expanded ? 'chevron.up' : 'chevron.down'}
          color={appColors.secondary}
          size={18}
        />
      </Pressable>
      <Text style={styles.source}>{manualHistoryReviewLabel(entry)}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: appRadii.xl,
    gap: appSpacing.lg,
    padding: appSpacing.xl,
  },
  summary: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.md,
    minHeight: 44,
  },
  copy: { flex: 1, minWidth: 0, gap: appSpacing.sm },
  metadata: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  date: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  badge: {
    color: appColors.primaryText,
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.md,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.tight,
    fontSize: appFontSizes.subhead,
  },
  entryTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title2,
    fontWeight: '600',
  },
  source: { color: appColors.secondary, fontSize: appFontSizes.subhead },
});

// Existing semantic accents distinguish record domains without changing their stored kind.
const kindColors = {
  diagnosis_history: {
    color: appColors.primaryText,
    backgroundColor: appColors.primarySoft,
  },
  procedure: { color: appColors.text, backgroundColor: appColors.purpleSoft },
  medication_context: {
    color: appColors.text,
    backgroundColor: appColors.greenSoft,
  },
  note: { color: appColors.secondary, backgroundColor: appColors.background },
};
