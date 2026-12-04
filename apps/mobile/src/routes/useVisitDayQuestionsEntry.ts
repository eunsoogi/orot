import { useAppointmentReminderRuntime } from '../appointmentReminders/AppointmentReminderContext';
import type { AppRouteContentProps } from './AppProps';

/** Associate the displayed visit with its guarded route, never with a model session. */
export function useVisitDayQuestionsEntry(
  active: boolean,
  appointment: AppRouteContentProps['nextAppointment'],
  actions: AppRouteContentProps['actions'],
) {
  const runtime = useAppointmentReminderRuntime();
  return (expectedStart?: string) => {
    if (!active || !appointment || !runtime) return;
    const route = actions.push('visit-day-questions');
    if (route) {
      runtime.overviewPreparationTargets.set(route.key, appointment.id);
      // A dated shortcut must open the same scheduled instant, even after a calendar edit.
      if (expectedStart !== undefined)
        runtime.visitDayExpectedStarts.set(
          route.key,
          Date.parse(expectedStart),
        );
    }
  };
}
