import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { useEffect, useRef, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { AppointmentRepository } from '@orot/storage';
import { t } from '../i18n';
import { CalendarMonthView } from './CalendarMonthView';
import { calendarQueryWindowFromCoverage } from './calendarMonth';
import { CalendarLinkingHeading } from './CalendarLinkingHeading';
import { CalendarQuickActions } from './CalendarQuickActions';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { calendarStyles as styles } from './calendarStyles';
import type { CalendarBridge, CalendarRangeBridge } from './types';
import { emptyCalendarAutoSyncState } from './calendarAutoSync';
import type { CalendarAutoSyncState } from './calendarAutoSync';
import { useCalendarLinking } from './useCalendarLinking';
import { CalendarSelectionSummary } from './CalendarSelectionSummary';
import { CalendarRouteActions } from './CalendarRouteActions';
import { ScheduleTimelineScene } from './ScheduleTimelineScene';
import type { ScheduleTimelineCandidate } from './ScheduleNativeTimelineCalendar';
import { useCalendarNavigationLeaveState } from './useCalendarNavigationLeaveState';
interface CalendarLinkingScreenProps {
  scrollHeader?: ReactNode;
  repository: AppointmentRepository;
  bridge: CalendarBridge & Partial<CalendarRangeBridge>;
  calendarSync?: CalendarAutoSyncState;
  adaptiveScheduleLayout?: boolean;
  embeddedInHubScroll?: boolean;
  flatSchedulePresentation?: boolean;
  continuousSchedule?: boolean;
  nativeTimelineCandidate?: ScheduleTimelineCandidate;
  heading?: string;
  onOpenAppointments?: () => void;
  onOpenMedicalAppointments?: () => void;
  onAppointmentsChanged?: () => void;
  onBack?: () => void;
  onOpenRecording?: () => void;
}
export default function CalendarLinkingScreen({
  scrollHeader,
  repository,
  bridge,
  calendarSync = emptyCalendarAutoSyncState,
  adaptiveScheduleLayout = false,
  embeddedInHubScroll = false,
  flatSchedulePresentation = false,
  continuousSchedule = false,
  nativeTimelineCandidate,
  heading = t('calendar.title'),
  onOpenAppointments,
  onOpenMedicalAppointments,
  onAppointmentsChanged,
  onBack,
  onOpenRecording,
}: CalendarLinkingScreenProps) {
  const navigationInset = useNavigationContentInset();
  const viewportInset = { ...navigationInset, paddingBottom: 0 };
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth: adaptiveScheduleLayout && !embeddedInHubScroll ? undefined : 0,
    trailingPadding: 20,
  });
  const calendar = useCalendarLinking(repository, bridge, calendarSync);
  const coverage = calendarSync.query;
  const queryWindow = coverage && calendarQueryWindowFromCoverage(coverage);
  const lastNotice = useRef('');
  const hasUnsavedSelection = useCalendarNavigationLeaveState({
    saving: calendar.saving,
    selectedEventIdentifier:
      calendar.selectedEvent?.calendarEventIdentifier ?? null,
    notice: calendar.notice,
  });
  const selectionSummary = (
    <CalendarSelectionSummary
      calendar={calendar}
      showNextVisit={adaptiveScheduleLayout && !continuousSchedule}
      flat={flatSchedulePresentation}
    />
  );
  const month = (
    <CalendarMonthView
      flat={flatSchedulePresentation}
      appointmentsLoading={calendar.loadingAppointments}
      candidatesLoaded={calendar.hasLoadedCandidates}
      events={calendar.events}
      linkedAppointment={calendar.nextVisitAppointment}
      onSelectEvent={calendar.selectEvent}
      queryWindow={queryWindow}
      resultsMayBeIncomplete={calendarSync.query?.complete === false}
      selectedEvent={calendar.selectedEvent}
      selectionDisabled={calendar.saving}
    />
  );
  useEffect(() => {
    if (
      calendar.notice === t('calendar.confirmed') &&
      lastNotice.current !== calendar.notice
    )
      onAppointmentsChanged?.();
    lastNotice.current = calendar.notice;
  }, [calendar.notice, onAppointmentsChanged]);
  const headingAndStatus = (
    <>
      <CalendarLinkingHeading
        heading={heading}
        flat={flatSchedulePresentation}
      />
      <CalendarQuickActions
        dock={flatSchedulePresentation}
        disabled={calendar.saving || hasUnsavedSelection}
        onOpenAppointments={onOpenAppointments}
        onOpenMedicalAppointments={onOpenMedicalAppointments}
      />
      {calendar.loadingAppointments ? (
        <Text testID="calendar-storage-loading">
          {t('appointments.opening')}
        </Text>
      ) : calendar.error === t('appointments.loadError') ? (
        <Button
          onPress={calendar.reloadAppointments}
          title={t('appointments.retry')}
        />
      ) : null}
      {calendar.pendingChange?.kind === 'changed' ? (
        <View style={styles.card} testID="calendar-change-warning">
          <Text style={styles.warning}>{t('calendar.eventChanged')}</Text>
          <Button
            onPress={calendar.reviewChangedEvent}
            testID="calendar-review-change"
            title={t('calendar.reviewChange')}
          />
        </View>
      ) : null}
      {calendar.pendingChange?.kind === 'missing' ? (
        <View style={styles.card} testID="calendar-missing-warning">
          <Text style={styles.warning}>{t('calendar.eventMissing')}</Text>
        </View>
      ) : null}
      {calendar.error ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID="calendar-error"
        >
          {calendar.error}
        </Text>
      ) : null}
      {calendar.notice && (
        <Text accessibilityLiveRegion="polite">{calendar.notice}</Text>
      )}
    </>
  );
  const content = (
    <>
      {!continuousSchedule && headingAndStatus}
      {continuousSchedule ? (
        <>
          <ScheduleTimelineScene
            nativeCandidate={nativeTimelineCandidate}
            sync={calendarSync}
            pinnedHeading={headingAndStatus}
            access={calendar.access}
            candidatesLoaded={
              calendar.hasLoadedCandidates && !calendar.loadingAppointments
            }
            events={calendar.events}
            linkedAppointment={calendar.nextVisitAppointment}
            selectedEvent={calendar.selectedEvent}
            selectionDisabled={calendar.saving}
            selectEvent={calendar.selectEvent}
            rangeBridge={bridge}
            coverage={queryWindow}
            trailingGutter={navigationInset.paddingRight ?? 20}
          />
          {calendar.selectedEvent && (
            <View style={{ paddingBottom: navigationInset.paddingBottom }}>
              {selectionSummary}
            </View>
          )}
        </>
      ) : adaptiveScheduleLayout ? (
        <AdaptiveColumns
          primary={
            <View style={styles.pageSections}>
              {month}
              {selectionSummary}
            </View>
          }
          routeKey="schedule"
          testID="schedule-adaptive-columns"
        />
      ) : (
        <>
          {selectionSummary}
          {month}
        </>
      )}
    </>
  );
  if (continuousSchedule)
    return (
      <View
        style={[
          styles.screen,
          styles.container,
          styles.flatContainer,
          viewportInset,
        ]}
        testID="schedule-continuous-route"
      >
        {content}
      </View>
    );
  if (embeddedInHubScroll)
    return (
      <View
        style={[
          styles.container,
          flatSchedulePresentation && styles.flatContainer,
        ]}
      >
        {content}
      </View>
    );
  return (
    <View style={styles.screen}>
      <ScrollView
        style={edge.scrollViewStyle}
        contentContainerStyle={[
          styles.container,
          navigationInset,
          edge.contentStyle,
        ]}
        {...edge.indicatorProps}
        testID="calendar-screen"
      >
        {scrollHeader && (
          <View style={styles.scrollHeader}>{scrollHeader}</View>
        )}
        {content}
      </ScrollView>
      <CalendarRouteActions
        onBack={onBack}
        onOpenRecording={onOpenRecording}
        disabled={calendar.saving}
      />
    </View>
  );
}
