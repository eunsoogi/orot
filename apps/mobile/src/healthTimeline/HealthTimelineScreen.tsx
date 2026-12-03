import { timelineRecordTime } from './timelineAppointmentTime';
import { useTimelineResults } from './useTimelineResults';
import {
  useCalendarCheckedTimelineReader,
  useTimelineCalendarAccess,
} from './useTimelineCalendarAccess';
import type { CalendarBridge } from '../calendar/types';
import { useMemo, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { formatRecordedAt } from '../recording/formatRecordedAt';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { ManualHistoryDatePicker } from '../manualHistory/ManualHistoryDatePicker';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { HealthTimelineDetailSheet } from './HealthTimelineDetailSheet';
import {
  timelineIdentity,
  timelinePreview,
  timelineSections,
} from './healthTimelinePresentation';
import {
  timelineDay,
  timelineFilters,
  timelineRange,
  type TimelineFilter,
  type TimelineQuery,
} from './healthTimelineRecords';
import {
  readProtectedTimeline,
  useTimelineReadAccess,
} from './timelineReadAccess';

const filters = [null, ...timelineFilters];
const label = (kind: TimelineFilter | null) =>
  t(`healthTimeline.kind.${kind ?? 'all'}`);
type Reader = typeof readProtectedTimeline;

/** The list owns one vertical scroll lane; source detail has its own native modal. */
export function HealthTimelineScreen({
  active,
  calendarBridge,
  read = readProtectedTimeline,
}: {
  readonly active: boolean;
  readonly calendarBridge: CalendarBridge;
  readonly read?: Reader;
}) {
  const [dates, setDates] = useState(() => {
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - 29);
    return { start: timelineDay(start), end: timelineDay(end) };
  });
  const [kind, setKind] = useState<TimelineFilter | null>(null);
  const { access, revision } = useTimelineReadAccess(active);
  const calendarGrant = useTimelineCalendarAccess(active, calendarBridge);
  const checkedRead = useCalendarCheckedTimelineReader(calendarGrant, read);
  // A foreground revision can follow a device time-zone change.
  const range = timelineRange(dates.start, dates.end);
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <TimelineResults
      key={JSON.stringify([active, revision, calendarGrant?.id, dates, kind])}
      access={active ? access : 'restricted'}
      calendarAllowed={calendarGrant !== null}
      dates={dates}
      kind={kind}
      onDatesChange={setDates}
      onFilterChange={setKind}
      range={range}
      read={checkedRead}
    />
  );
}

function TimelineResults({
  access,
  calendarAllowed,
  dates,
  kind,
  onDatesChange,
  onFilterChange,
  range,
  read,
}: {
  readonly access: ReturnType<typeof useTimelineReadAccess>['access'];
  readonly calendarAllowed: boolean;
  readonly dates: { start: string; end: string };
  readonly kind: TimelineFilter | null;
  readonly onDatesChange: (dates: { start: string; end: string }) => void;
  readonly onFilterChange: (kind: TimelineFilter | null) => void;
  readonly range: TimelineQuery['range'] | null;
  readonly read: Reader;
}) {
  const { page, detail, loadMore, openRecord, closeDetail, retry } =
    useTimelineResults(access, read, range, kind, calendarAllowed);
  const [picker, setPicker] = useState({ id: 0, date: dates.start });
  const dateTarget = useRef<'start' | 'end' | null>(null);
  const [dateError, setDateError] = useState(false);
  function openDate(target: 'start' | 'end') {
    if (dateTarget.current) return;
    dateTarget.current = target;
    setDateError(false);
    setPicker(previous => ({ id: previous.id + 1, date: dates[target] }));
  }

  const restricted = access === 'restricted' || page.status === 'restricted';
  const sections = useMemo(
    () => timelineSections(page.records),
    [page.records],
  );
  const footer = !range
    ? t('healthTimeline.invalidRange')
    : restricted
      ? t('healthTimeline.restricted')
      : access === 'checking' || page.status === 'loading'
        ? t('healthTimeline.loading')
        : page.status === 'failed'
          ? t('healthTimeline.failed')
          : page.records.length === 0
            ? t('healthTimeline.empty')
            : null;

  return (
    <>
      <SectionList
        testID="health-timeline-list"
        style={styles.list}
        contentContainerStyle={styles.content}
        sections={restricted ? [] : sections}
        stickySectionHeadersEnabled={false}
        keyExtractor={timelineIdentity}
        renderSectionHeader={({ section }) => (
          <AppText accessibilityRole="header" style={styles.day}>
            {section.title}
          </AppText>
        )}
        renderItem={({ item }) => (
          <AppButton
            variant="list"
            title={
              label(item.kind === 'encounter' ? 'appointment' : item.kind) +
              ' · ' +
              formatRecordedAt(timelineRecordTime(item))
            }
            summary={timelinePreview(item)}
            testID="health-timeline-source"
            onPress={() => openRecord(item)}
          />
        )}
        ListHeaderComponent={
          <View style={styles.controls}>
            <PageHeading testID="health-timeline-title">
              {t('healthTimeline.title')}
            </PageHeading>
            <AppButton
              variant="secondary"
              title={t('healthTimeline.start', { day: dates.start })}
              onPress={() => openDate('start')}
            />
            <AppButton
              variant="secondary"
              title={t('healthTimeline.end', { day: dates.end })}
              onPress={() => openDate('end')}
            />
            {dateError ? (
              <AppText accessibilityRole="alert">
                {t('manualHistory.form.datePickerError')}
              </AppText>
            ) : null}
            <View style={styles.filters}>
              {filters.map(filter => (
                <AppButton
                  key={filter ?? 'all'}
                  title={label(filter)}
                  variant={kind === filter ? 'neutral' : 'secondary'}
                  accessibilityState={{ selected: kind === filter }}
                  onPress={() => onFilterChange(filter)}
                />
              ))}
            </View>
            {!calendarAllowed && (!kind || kind === 'appointment') ? (
              <AppText>{t('healthTimeline.calendarRestricted')}</AppText>
            ) : null}
          </View>
        }
        ListFooterComponent={
          <View style={styles.controls}>
            {footer ? (
              <AppText accessibilityLiveRegion="polite">{footer}</AppText>
            ) : null}
            {page.status === 'failed' && !page.next ? (
              <AppButton
                title={t('healthRecords.retry')}
                variant="secondary"
                onPress={retry}
              />
            ) : null}
            {!restricted && page.next ? (
              <AppButton
                title={
                  page.status === 'failed'
                    ? t('healthRecords.retry')
                    : t('healthTimeline.more')
                }
                variant="secondary"
                busy={page.status === 'loading'}
                onPress={loadMore}
              />
            ) : null}
          </View>
        }
      />
      <ManualHistoryDatePicker
        request={picker}
        onResult={result => {
          const target = dateTarget.current;
          dateTarget.current = null;
          if (target && result.error) setDateError(true);
          if (target && result.date)
            onDatesChange({ ...dates, [target]: result.date });
        }}
      />
      <HealthTimelineDetailSheet detail={detail} closeDetail={closeDetail} />
    </>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { gap: 12, padding: 16 },
  controls: { gap: 8 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  day: { fontWeight: '700', paddingVertical: 8 },
});
