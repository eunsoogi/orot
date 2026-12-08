import { useStartupOverviewGroupReceipt } from '../appEntry/StartupOverviewViewReceipts';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Appointment } from '@orot/storage';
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
import type { ReactNode } from 'react';
import { usePublishOverviewVisitSelection } from './overview/overviewVisitSelection';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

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
  const { fontScale } = useWindowDimensions();
  const nextAppointment =
    appointment && appointment.status !== 'cancelled' ? appointment : null;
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
    <View testID="overview-next-visit-panel">
      <View
        testID={nextAppointment ? 'overview-next-appointment' : undefined}
        style={upcomingVisitSectionStyle}
      >
        <UpcomingVisitHeading
          label={t('overview.nextAppointment')}
          testID="overview-next-visit-heading"
        />
        {appointmentState === 'loading' ? (
          <View
            style={nextAppointment ? styles.refreshRow : styles.initialRead}
          >
            {!nextAppointment ? (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={styles.placeholder}
              />
            ) : null}
            <View style={styles.refreshRow}>
              <AppProgress accessibilityElementsHidden />
              <Text
                accessibilityLiveRegion="polite"
                testID="overview-appointment-loading"
              >
                {t('appointments.loading')}
              </Text>
            </View>
          </View>
        ) : appointmentState === 'failed' ? (
          <View style={styles.inlineState}>
            <Text accessibilityRole="alert">{t('appointments.loadError')}</Text>
          </View>
        ) : null}
        {nextAppointment ? (
          <>
            <UpcomingVisitDetails
              title={
                nextAppointment.clinicLabel ??
                nextAppointment.calendarEventSnapshot?.title ??
                t('appointments.fallbackTitle')
              }
              time={appointmentTimeLabel(nextAppointment)}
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
            {children}
          </>
        ) : appointmentState === 'ready' ? (
          <Pressable
            accessibilityRole="button"
            onPress={onOpenSchedule}
            style={styles.emptyAppointment}
            testID="overview-open-schedule"
          >
            <Text style={styles.emptyText}>{t('overview.noAppointment')}</Text>
            <AppSymbol
              name="chevron.right"
              size={14}
              color={appColors.secondary}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyAppointment: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: appSpacing.sm,
    minHeight: 44,
  },
  emptyText: {
    color: appColors.secondary,
    flexShrink: 1,
    fontSize: appFontSizes.callout,
  },
  inlineState: { gap: appSpacing.sm },
  initialRead: {
    minHeight: 84,
    gap: appSpacing.compact,
    justifyContent: 'center',
  },
  refreshRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  placeholder: {
    width: '45%',
    height: 16,
    borderRadius: appRadii.sm,
    backgroundColor: appColors.border,
  },
});
