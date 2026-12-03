import { useMemo, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { ManualHistoryDatePicker } from '../manualHistory/ManualHistoryDatePicker';
import { formatRecordedAt } from '../recording/formatRecordedAt';
import { HealthTimelineDetailSheet } from './HealthTimelineDetailSheet';
import {
  timelineIdentity,
  timelinePreview,
  timelineSections,
} from './healthTimelinePresentation';
import {
  timelineFilters,
  type TimelineFilter,
  type TimelineQuery,
} from './healthTimelineRecords';
import { timelineRecordTime } from './timelineAppointmentTime';
import type {
  readProtectedTimeline,
  useTimelineReadAccess,
} from './timelineReadAccess';
import { useTimelineResults } from './useTimelineResults';

const filters = [null, ...timelineFilters];
const label = (kind: TimelineFilter | null) =>
  t(`healthTimeline.kind.${kind ?? 'all'}`);

export function TimelineResults({
  active,
  access,
  ready,
  calendarStatus,
  detailNotice,
  onDetailState,
  onProtectionCover,
  dates,
  kind,
  onDatesChange,
  onFilterChange,
  range,
  read,
}: {
  readonly active: boolean;
  readonly access: ReturnType<typeof useTimelineReadAccess>['access'];
  readonly ready: boolean;
  readonly calendarStatus: 'checking' | 'allowed' | 'restricted';
  readonly detailNotice: boolean;
  readonly onDetailState: (state: 'opened' | 'closed' | 'retired') => void;
  readonly onProtectionCover: () => void;
  readonly dates: { start: string; end: string };
  readonly kind: TimelineFilter | null;
  readonly onDatesChange: (dates: { start: string; end: string }) => void;
  readonly onFilterChange: (kind: TimelineFilter | null) => void;
  readonly range: TimelineQuery['range'] | null;
  readonly read: typeof readProtectedTimeline;
}) {
  const calendarAllowed = calendarStatus === 'allowed';
  const includesVisits = !kind || kind === 'appointment';
  const { page, detail, loadMore, openRecord, closeDetail, retry } =
    useTimelineResults(
      access,
      ready,
      read,
      range,
      kind,
      calendarAllowed,
      onDetailState,
    );
  const [picker, setPicker] = useState({ id: 0, date: dates.start });
  const dateTarget = useRef<'start' | 'end' | null>(null);
  const [dateError, setDateError] = useState(false);
  function openDate(target: 'start' | 'end') {
    if (!ready || dateTarget.current) return;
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
            ? includesVisits && calendarStatus === 'restricted'
              ? t('healthTimeline.availableEmpty')
              : includesVisits && calendarStatus === 'checking'
                ? null
                : t('healthTimeline.empty')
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
            disabled={!ready}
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
              disabled={!ready}
              onPress={() => openDate('start')}
            />
            <AppButton
              variant="secondary"
              title={t('healthTimeline.end', { day: dates.end })}
              disabled={!ready}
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
                  disabled={!ready}
                  onPress={() => {
                    if (ready) onFilterChange(filter);
                  }}
                />
              ))}
            </View>
            {detailNotice ? (
              <AppText
                accessibilityLiveRegion="polite"
                testID="health-timeline-detail-retired"
              >
                {t('healthTimeline.detailRetired')}
              </AppText>
            ) : null}
            {includesVisits && calendarStatus !== 'allowed' ? (
              <AppText accessibilityLiveRegion="polite">
                {calendarStatus === 'checking'
                  ? t('healthTimeline.calendarChecking')
                  : t('healthTimeline.calendarRestricted')}
              </AppText>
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
                disabled={!ready}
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
                disabled={!ready}
                busy={page.status === 'loading' && ready}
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
      <HealthTimelineDetailSheet
        active={active}
        detail={detail}
        closeDetail={closeDetail}
        onProtectionCover={onProtectionCover}
      />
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
