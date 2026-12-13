import {
  dailyReportCoverageMeaning,
  transcriptNoneIncluded,
} from './dailyReportCoverageMeaning';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DailyReportSourceCoverage } from '@orot/domain';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { formatDateTime, formatNumber, t } from '../../i18n';
import {
  isDailyReportRecordSource,
  limitationLabel,
  sourceLabel,
  sourceSymbol,
  statusLabel,
  statusVisual,
  syncStatusLabel,
} from './dailyReportCoveragePresentation';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';
import { appFontSizes } from '../../layout/appTypography';

/** An absent snapshot does not prove that each source is empty. */
export function DailyReportCoverageEmptyCard() {
  const label = t('dailyReport.coverage.none');
  return (
    <View accessible accessibilityLabel={label} style={styles.card}>
      <AppText>{label}</AppText>
    </View>
  );
}

/** Shows one source's verified state and reveals details only when requested. */
export function DailyReportCoverageCard({
  item,
  sourceCounts,
  timeZone,
}: {
  readonly item: DailyReportSourceCoverage;
  readonly sourceCounts?: ReadonlyMap<string, number>;
  readonly timeZone: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const name = sourceLabel(item.source);
  const meaning = dailyReportCoverageMeaning(item);
  const state = statusLabel(meaning);
  const visual = statusVisual(meaning);
  const hasRecordSource =
    isDailyReportRecordSource(item.source) ||
    sourceCounts?.has(item.source) === true;
  const countText = hasRecordSource
    ? sourceCounts === undefined
      ? t('dailyReport.coverage.countUnknown')
      : t('dailyReport.coverage.count', {
          count: formatNumber(sourceCounts.get(item.source) ?? 0),
        })
    : undefined;
  const syncText = hasRecordSource ? syncStatusLabel(item) : undefined;
  const freshnessText = hasRecordSource
    ? item.availableThrough
      ? t('dailyReport.sourceTime', {
          time: formatDateTime(new Date(item.availableThrough), timeZone),
        })
      : t('dailyReport.coverage.freshnessUnknown')
    : undefined;
  const summaryLabel = [name, state, countText, syncText, freshnessText]
    .filter((value): value is string => Boolean(value))
    .join('. ');
  const limitations = [
    ...new Set(
      item.limitationCodes
        .filter(code => code !== transcriptNoneIncluded)
        .map(limitationLabel)
        .filter((label): label is string => label !== undefined),
    ),
  ];
  const hasDetails = Boolean(
    item.lastSuccessfulAt || item.lastAttemptAt || limitations.length,
  );
  const detailTitle = t(
    expanded
      ? 'dailyReport.coverage.details.hide'
      : 'dailyReport.coverage.details.show',
  );

  return (
    <View style={styles.card} testID={`daily-report-coverage-${item.source}`}>
      <View accessible accessibilityLabel={summaryLabel}>
        <View style={styles.heading}>
          <AppSymbol name={sourceSymbol(item.source)} />
          <AppText accessibilityRole="header" style={styles.title}>
            {name}
          </AppText>
        </View>
        {state ? (
          <View style={[styles.badge, { backgroundColor: visual.surface }]}>
            <AppSymbol name={visual.symbol} color={visual.color} size={16} />
            <AppText style={[styles.badgeText, { color: visual.color }]}>
              {state}
            </AppText>
          </View>
        ) : null}
        {countText ? <AppText style={styles.count}>{countText}</AppText> : null}
        {syncText || freshnessText ? (
          <View style={styles.metadata}>
            {syncText ? (
              <AppText style={styles.metadataText}>{syncText}</AppText>
            ) : null}
            {freshnessText ? (
              <AppText style={styles.metadataText}>{freshnessText}</AppText>
            ) : null}
          </View>
        ) : null}
      </View>
      {hasDetails ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}: ${detailTitle}`}
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(value => !value)}
            style={styles.detailsToggle}
          >
            <AppText style={styles.detailsToggleText}>{detailTitle}</AppText>
            <AppSymbol
              name={expanded ? 'chevron.up' : 'chevron.down'}
              color={appColors.primaryText}
              size={16}
            />
          </Pressable>
          {expanded ? (
            <View style={styles.details}>
              {item.lastSuccessfulAt ? (
                <AppText>
                  {t('dailyReport.coverage.lastSuccessful', {
                    time: formatDateTime(
                      new Date(item.lastSuccessfulAt),
                      timeZone,
                    ),
                  })}
                </AppText>
              ) : null}
              {item.lastAttemptAt ? (
                <AppText>
                  {t('dailyReport.coverage.lastAttempt', {
                    time: formatDateTime(
                      new Date(item.lastAttemptAt),
                      timeZone,
                    ),
                  })}
                </AppText>
              ) : null}
              {limitations.map((limitation, limitationIndex) => (
                <AppText key={`${item.source}:${limitationIndex}`}>
                  {limitation}
                </AppText>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexBasis: 160,
    flexGrow: 1,
    minWidth: 150,
    maxWidth: '100%',
    gap: appSpacing.sm,
    borderWidth: 0,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.surface,
    padding: appSpacing.md,
  },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  title: {
    flexShrink: 1,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.tight,
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  badgeText: {
    flexShrink: 1,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  count: {
    fontSize: appFontSizes.subhead,
    fontWeight: '500',
  },
  metadata: {
    gap: appSpacing.xs,
  },
  metadataText: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
  },
  detailsToggle: {
    minWidth: 44,
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.xs,
  },
  detailsToggleText: {
    color: appColors.primaryText,
    flexShrink: 1,
    fontSize: appFontSizes.subhead,
  },
  details: {
    gap: appSpacing.tight,
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.sm,
  },
});
