import { useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import type { ReactNode } from 'react';
import type { Appointment } from '@orot/storage';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { useAppointmentReminderRuntime } from './AppointmentReminderContext';
import type { AppointmentReminderRuntime } from './AppointmentReminderContext';
import { appointmentStartTime } from '../calendar/appointmentTime';
import { beginReminderAction } from './reminderActionObservation';
import {
  AppointmentReminderActionCell as ActionCell,
  AppointmentReminderActionRow as ActionRow,
} from './AppointmentReminderActionRow';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Side-by-side panels need room for the reminder copy and its choice row. */
const REMINDER_TWO_PANEL_MIN_WIDTH = 480;

/** Permission is requested only by an explicit card action; default is off. */
export function AppointmentReminderControls({
  appointment,
  additionalAction,
}: {
  readonly appointment: Appointment;
  /** The appointment card owns this action and its callback, but shares the row. */
  readonly additionalAction?: ReactNode;
}) {
  const runtime = useAppointmentReminderRuntime();
  const { fontScale } = useWindowDimensions();
  const textScale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;
  if (
    !runtime ||
    !['scheduled', 'rescheduled'].includes(appointment.status) ||
    appointmentStartTime(appointment) <= Date.now()
  ) {
    return additionalAction ? (
      <ActionRow textScale={textScale}>
        {minimumCellWidth => (
          <ActionCell minimumWidth={minimumCellWidth}>
            {additionalAction}
          </ActionCell>
        )}
      </ActionRow>
    ) : null;
  }
  return (
    <Controls
      additionalAction={additionalAction}
      runtime={runtime}
      appointment={appointment}
    />
  );
}

function Controls({
  runtime,
  appointment,
  additionalAction,
}: {
  readonly runtime: AppointmentReminderRuntime;
  readonly appointment: Appointment;
  readonly additionalAction?: ReactNode;
}) {
  const coordinator = runtime.coordinator;
  const { fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const state = useSyncExternalStore(
    coordinator.subscribe,
    coordinator.getSnapshot,
  );
  const selected = state.selection?.appointmentId === appointment.id;
  const textScale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;
  const horizontal =
    !additionalAction &&
    measuredWidth !== null &&
    measuredWidth >= REMINDER_TWO_PANEL_MIN_WIDTH * textScale;
  const select = (leadMinutes: 60 | 1440 | null) => {
    const settle = beginReminderAction(coordinator.getSnapshot(), coordinator);
    coordinator
      .select(
        leadMinutes === null
          ? null
          : { appointmentId: appointment.id, leadMinutes },
      )
      .then(
        () => settle('resolve', coordinator.getSnapshot()),
        error => settle('reject', coordinator.getSnapshot(), error),
      );
  };
  return (
    <View
      // The detail panel can be narrower than the window; size this control from its own parent.
      onLayout={({ nativeEvent: { layout } }) => {
        const nextWidth = layout.width;
        if (!Number.isFinite(nextWidth) || nextWidth <= 0) return;
        setMeasuredWidth(previous =>
          previous !== null && Math.abs(previous - nextWidth) < 0.5
            ? previous
            : nextWidth,
        );
      }}
      style={[styles.container, horizontal && styles.horizontal]}
      testID="appointment-reminder-controls"
    >
      <View style={[styles.preview, horizontal && styles.horizontalPanel]}>
        <AppText
          accessibilityRole="header"
          style={styles.title}
          testID="appointment-reminder-title"
        >
          {t('appointments.reminder.title')}
        </AppText>
        <AppText>{t('appointments.preparation.oneReminder')}</AppText>
        <AppText>{t('appointments.preparation.lockScreenPrivacy')}</AppText>
      </View>
      <ActionRow
        style={horizontal && styles.horizontalPanel}
        textScale={textScale}
      >
        {minimumCellWidth => (
          <>
            {([60, 1440] as const).map(minutes => {
              const label =
                minutes === 60
                  ? t('appointments.preparation.hourBefore')
                  : t('appointments.preparation.dayBefore');
              const isSelected =
                selected && state.selection?.leadMinutes === minutes;
              return (
                <ActionCell key={minutes} minimumWidth={minimumCellWidth}>
                  <AppButton
                    accessibilityLabel={label}
                    accessibilityState={{ selected: isSelected }}
                    disabled={state.busy}
                    onPress={() => select(minutes)}
                    size="compact"
                    style={isSelected ? styles.selectedReminder : undefined}
                    testID={`appointment-reminder-${appointment.id}-${minutes}`}
                    title={label.replace(' ', '\n')}
                    variant={isSelected ? 'primary' : 'secondary'}
                  />
                </ActionCell>
              );
            })}
            {additionalAction ? (
              <ActionCell minimumWidth={minimumCellWidth}>
                {additionalAction}
              </ActionCell>
            ) : null}
          </>
        )}
      </ActionRow>
      {selected ? (
        <View style={styles.feedback}>
          <AppText accessibilityLiveRegion="polite">
            {state.status === 'scheduled'
              ? t('appointments.preparation.scheduled')
              : t('appointments.preparation.unscheduled')}
          </AppText>
          <AppButton
            title={t('appointments.preparation.disableReminder')}
            disabled={state.busy}
            size="compact"
            onPress={() => select(null)}
            testID={`appointment-reminder-off-${appointment.id}`}
            variant="secondary"
          />
        </View>
      ) : null}
      {state.status === 'error' || state.status === 'denied' ? (
        <AppText accessibilityRole="alert">
          {state.status === 'denied'
            ? t('appointments.preparation.permissionDenied')
            : t('appointments.preparation.updateFailed')}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexDirection: 'column', gap: appSpacing.md, minWidth: 0 },
  horizontal: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.lg,
  },
  preview: { gap: appSpacing.sm, minWidth: 0 },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
  },
  selectedReminder: {
    borderColor: appColors.primaryAction,
    borderWidth: 1,
  },
  feedback: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
    minWidth: 0,
  },
  horizontalPanel: { flex: 1 },
});
