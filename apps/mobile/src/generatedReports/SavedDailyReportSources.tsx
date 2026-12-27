import { TimestampSchema } from '@orot/domain';
import { StyleSheet, View } from 'react-native';
import { sourceLabel } from '../aiFeatures/integration/dailyReportCoveragePresentation';
import { formatDate, t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import {
  ConversationCitationList,
  ConversationSourceMetadataPill,
} from '../ragConversation/ConversationSourcePill';
import { civilTimeFormatter } from '../i18n/civilTime';

type Extent = { first: number; last: number };

export interface SavedDailySource {
  readonly source: string;
  // Historical display decodes saved snapshots without revalidating lineage.
  readonly occurrence?: unknown;
}

/** Invalid optional metadata does not turn a saved report into a load error. */
function occurrenceExtent(occurrence: unknown): Extent | undefined {
  if (
    !occurrence ||
    typeof occurrence !== 'object' ||
    Array.isArray(occurrence)
  )
    return;
  const { startInclusive, endExclusive } = occurrence as Record<
    string,
    unknown
  >;
  const start = TimestampSchema.safeParse(startInclusive);
  if (!start.success) return;
  const first = Date.parse(start.data);
  if (!Number.isFinite(first)) return;
  if (endExclusive === undefined) return { first, last: first };
  const end = TimestampSchema.safeParse(endExclusive);
  if (!end.success) return;
  const exclusive = Date.parse(end.data);
  if (!Number.isFinite(exclusive) || exclusive <= first) return;
  // An exclusive local midnight belongs to the preceding date.
  return { first, last: Math.max(first, exclusive - 1) };
}

function usableTimeZone(value: string | undefined) {
  if (!value) return;
  try {
    return civilTimeFormatter(undefined, {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** The row describes verified dates of the retained evidence, not continuous coverage. */
function sourceRows(
  records: readonly SavedDailySource[],
  savedTimeZone?: string,
) {
  const timeZone = usableTimeZone(savedTimeZone);
  const rows = new Map<string, Extent | undefined>();
  for (const { source, occurrence } of records) {
    const label = sourceLabel(source);
    const previous = rows.get(label);
    const extent = timeZone ? occurrenceExtent(occurrence) : undefined;
    rows.set(
      label,
      extent
        ? {
            first: Math.min(previous?.first ?? extent.first, extent.first),
            last: Math.max(previous?.last ?? extent.last, extent.last),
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

export function SavedDailyReportSources({
  records,
  timeZone,
}: {
  readonly records?: readonly SavedDailySource[];
  readonly timeZone?: string;
}) {
  const rows = sourceRows(records ?? [], timeZone);
  if (!rows.length) return null;
  return (
    <View style={styles.list}>
      <AppText accessibilityRole="header" style={appTypography.bodyStrong}>
        {t('dailyReport.overview.detailSources')}
      </AppText>
      <ConversationCitationList count={rows.length} wrap>
        {visible =>
          rows
            .slice(0, visible)
            .map(({ label, period }) => (
              <ConversationSourceMetadataPill
                key={label}
                caption={label}
                detail={period}
              />
            ))
        }
      </ConversationCitationList>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: appSpacing.sm },
});
