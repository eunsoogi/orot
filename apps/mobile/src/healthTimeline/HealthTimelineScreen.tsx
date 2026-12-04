import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { CalendarBridge } from '../calendar/types';
import { useNavigationLeaveStateRegistration } from '../navigation';
import {
  timelineDay,
  timelineRange,
  type TimelineFilter,
} from './healthTimelineRecords';
import {
  readProtectedTimeline,
  useTimelineSourceRevision,
} from './timelineReadAccess';
import {
  useCalendarCheckedTimelineReader,
  useTimelineCalendarAccess,
} from './useTimelineCalendarAccess';
import { TimelineResults } from './TimelineResults';

/** The list owns one vertical scroll lane; source detail has its own native modal. */
export function HealthTimelineScreen({
  active,
  calendarBridge,
  read = readProtectedTimeline,
}: {
  readonly active: boolean;
  readonly calendarBridge: CalendarBridge;
  readonly read?: typeof readProtectedTimeline;
}) {
  const [dates, setDates] = useState(() => {
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - 29);
    return { start: timelineDay(start), end: timelineDay(end) };
  });
  const [kind, setKind] = useState<TimelineFilter | null>(null);
  // Only an explicit data change replaces the page; returns and locks keep it.
  const revision = useTimelineSourceRevision();
  const calendar = useTimelineCalendarAccess(active, calendarBridge);
  const checkedRead = useCalendarCheckedTimelineReader(calendar.grant, read);
  const resultKey = JSON.stringify([revision, calendar.grant?.id, dates, kind]);
  const detailOpen = useRef(false);
  const [detailNotice, setDetailNotice] = useState(false);
  const onDetailState = useCallback(
    (state: 'opened' | 'closed' | 'retired') => {
      detailOpen.current = state === 'opened';
      setDetailNotice(state === 'retired');
    },
    [],
  );
  useLayoutEffect(() => {
    // An explicit data or Calendar change replaces the child and drops its sensitive data.
    if (detailOpen.current) onDetailState('retired');
  }, [onDetailState, resultKey]);
  useEffect(() => {
    if (active && detailNotice && Platform.OS === 'ios')
      AccessibilityInfo.announceForAccessibility(
        t('healthTimeline.detailRetired'),
      );
  }, [active, detailNotice]);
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
    <View
      pointerEvents={active ? 'auto' : 'none'}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      style={styles.surface}
    >
      <TimelineResults
        key={resultKey}
        active={active}
        ready={active && calendar.ready}
        calendarStatus={calendar.status}
        detailNotice={detailNotice}
        onDetailState={onDetailState}
        dates={dates}
        kind={kind}
        onDatesChange={setDates}
        onFilterChange={setKind}
        range={range}
        read={checkedRead}
      />
    </View>
  );
}

const styles = StyleSheet.create({ surface: { flex: 1 } });
