import type { DailyReportSourceRecord } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { sourceLabel } from '../../aiFeatures/integration/dailyReportCoveragePresentation';
import { formatDate, t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';

type Extent = { first: number; last: number };

/** The row describes dates of the retained evidence, not continuous coverage. */
function sourceRows(
  records: readonly DailyReportSourceRecord[],
  timeZone?: string,
) {
  const rows = new Map<string, Extent | undefined>();
  for (const { source, occurrence } of records) {
    const label = sourceLabel(source);
    const previous = rows.get(label);
    const first = Date.parse(occurrence.startInclusive);
    // A range ending at local midnight did not include the following day.
    const end = occurrence.endExclusive
      ? Date.parse(occurrence.endExclusive) - 1
      : first;
    const last = Number.isFinite(end) ? Math.max(first, end) : first;
    rows.set(
      label,
      timeZone && Number.isFinite(first)
        ? {
            first: Math.min(previous?.first ?? first, first),
            last: Math.max(previous?.last ?? last, last),
          }
        : previous,
    );
  }
  return [...rows].map(([label, extent]) => {
    if (!extent || !timeZone) return { label };
    const first = new Date(extent.first);
    const last = new Date(extent.last);
    const year = { timeZone, year: 'numeric' } as const;
    const dates: Intl.DateTimeFormatOptions = {
      timeZone,
      month: 'numeric',
      day: 'numeric',
      ...(formatDate(first, year) !== formatDate(last, year)
        ? { year: 'numeric' }
        : {}),
    };
    const from = formatDate(first, dates);
    const to = formatDate(last, dates);
    return { label, period: from === to ? from : `${from} – ${to}` };
  });
}

export function OverviewDailyReportSources({
  records,
  timeZone,
}: {
  readonly records?: readonly DailyReportSourceRecord[];
  readonly timeZone?: string;
}) {
  const rows = sourceRows(records ?? [], timeZone);
  if (!rows.length) return null;
  return (
    <View style={styles.list}>
      <AppText accessibilityRole="header" style={appTypography.bodyStrong}>
        {t('dailyReport.overview.detailSources')}
      </AppText>
      {rows.map(({ label, period }) => (
        <View key={label} style={styles.row}>
          <AppText style={styles.name}>{label}</AppText>
          {period ? <AppText style={styles.period}>{period}</AppText> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: appSpacing.sm },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: appSpacing.xs,
  },
  name: { flexShrink: 1 },
  period: { color: appColors.secondary, flexShrink: 1 },
});
