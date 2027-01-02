import { useStartupOverviewGroupReceipt } from '../appEntry/StartupOverviewViewReceipts';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Appointment } from '@orot/storage';
import { useLaidOutSize } from '../layout/useLaidOutSize';
import { AppProgress } from '../layout/AppProgress';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import {
  UpcomingVisitDetails,
  UpcomingVisitHeading,
  upcomingVisitSectionStyle,
} from '../layout/UpcomingVisitHeading';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { appointmentTimeLabel } from './nextAppointment';
import { useState, type ReactNode } from 'react';
import { usePublishOverviewVisitSelection } from './overview/overviewVisitSelection';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { OverviewWidgetStatusLine } from './overview/OverviewWidgetStatusLine';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';

interface OverviewNextVisitCardProps {
  readonly children?: ReactNode;
  readonly appointment: Appointment | null;
  readonly appointmentState: 'loading' | 'ready' | 'failed';
  readonly onOpenSchedule: () => void;
}

/** One informational visit section, with its independent Schedule entry. */
export function OverviewNextVisitCard({
  children,
  appointment,
  appointmentState,
  onOpenSchedule,
}: OverviewNextVisitCardProps) {
  const { fontScale = 1, width: windowWidth } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(0);
  const host = useLaidOutSize(({ width }) => setContentWidth(width));
  const laneWidth = useNavigationContentFrame()?.availableContentFrame.width;
  const nextAppointment =
    appointment && appointment.status !== 'cancelled' ? appointment : null;
  // onLayout measures the Overview content after shell insets and the Duo rail.
  const columns =
    Boolean(nextAppointment && children) &&
    Math.min(contentWidth, windowWidth, laneWidth ?? windowWidth) >= 600 &&
    fontScale < 2;
  // The existing retained details remain visible during progress and failure.
  usePublishOverviewVisitSelection(nextAppointment);
  useStartupOverviewGroupReceipt(
    'nextVisit',
    appointmentState === 'loading'
      ? undefined
      : appointmentState === 'failed'
        ? 'unavailable'
        : nextAppointment
          ? 'ready'
          : 'verified-empty',
  );
  return (
    <View
      ref={host}
      testID="overview-next-visit-panel"
      style={columns ? styles.columns : styles.stack}
      onLayout={event => setContentWidth(event.nativeEvent.layout.width)}
    >
      <View
        testID={nextAppointment ? 'overview-next-appointment' : undefined}
        style={[upcomingVisitSectionStyle, columns && styles.column]}
      >
        <UpcomingVisitHeading
          label={t('overview.nextAppointment')}
          testID="overview-next-visit-heading"
        />
        {appointmentState === 'loading' && nextAppointment ? (
          // A shown visit stays while it is read again, with a quiet note.
          <View style={styles.refreshRow}>
            <AppProgress accessibilityElementsHidden />
            <Text
              accessibilityLiveRegion="none"
              style={styles.emptyText}
              testID="overview-appointment-loading"
            >
              {t('overview.nextVisitLoading')}
            </Text>
          </View>
        ) : appointmentState !== 'ready' ? (
          <OverviewWidgetStatusLine
            loading={appointmentState === 'loading'}
            failed={appointmentState === 'failed'}
            loadingText={t('overview.nextVisitLoading')}
            errorText={t('appointments.loadError')}
            testID="overview-appointment-loading"
          />
        ) : null}
        {nextAppointment ? (
          <>
            <UpcomingVisitDetails
              title={
                nextAppointment.calendarEventSnapshot?.title?.trim() ||
                nextAppointment.clinicLabel?.trim() ||
                t('appointments.fallbackTitle')
              }
              time={appointmentTimeLabel(nextAppointment)}
              hideCountdown
              startsAt={nextAppointment.effectiveAt}
              stackTitle={fontScale >= 2}
              testIDs={{
                details: 'overview-next-visit-details',
                titleRow: 'overview-next-visit-title-row',
                title: 'overview-next-appointment-clinic',
                countdown: 'overview-next-visit-countdown',
                timeRow: 'overview-next-visit-time-row',
                time: 'overview-next-visit-time',
              }}
            />
          </>
        ) : appointmentState === 'ready' ? (
          <>
            <Text style={styles.emptyText}>{t('overview.noAppointment')}</Text>
            <Pressable
              accessibilityRole="link"
              onPress={onOpenSchedule}
              style={styles.scheduleLink}
              testID="overview-open-schedule"
            >
              <Text style={styles.scheduleLabel}>
                {t('overview.openSchedule')}
              </Text>
              <AppSymbol
                name="chevron.right"
                size={14}
                color={appColors.primaryText}
              />
            </Pressable>
          </>
        ) : null}
      </View>
      {nextAppointment && children ? (
        <View style={columns ? styles.column : undefined}>{children}</View>
      ) : (
        // A withheld visit artifact must still mount to settle startup without drawing UI.
        children
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: appSpacing.lg },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.xl,
  },
  column: { flex: 1, minWidth: 0 },
  scheduleLink: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.xs,
    minHeight: 44,
  },
  scheduleLabel: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
    flexShrink: 1,
  },
  emptyText: {
    color: appColors.secondary,
    flexShrink: 1,
    fontSize: appFontSizes.callout,
  },
  refreshRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
});
